// LongStatus download manager: real HTTP(S) downloads with retries, stall
// detection, checksum verification, and structured progress/event state.
import http from 'node:http'
import https from 'node:https'
import tls from 'node:tls'
import crypto from 'node:crypto'
import path from 'node:path'
import os from 'node:os'
import { promises as fsp, createReadStream } from 'node:fs'
import { URL } from 'node:url'

export const USER_RELEVANT_EVENTS = new Set([
  'http_error',
  'stall',
  'disconnect',
  'checksum_mismatch',
  'retry',
  'final_failure',
])

const FAULT_EVENT_TYPES = new Set([
  'http_error',
  'stall',
  'disconnect',
  'checksum_mismatch',
  'retry',
  'final_failure',
])

const MAX_REDIRECTS = 5
const MAX_HISTORY = 100
const MB = 1024 * 1024

function clampNumber(value, min, max, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, n))
}

function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve()
      return
    }
    const timer = setTimeout(done, ms)
    function done() {
      cleanup()
      resolve()
    }
    function cleanup() {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
    }
    signal?.addEventListener('abort', done, { once: true })
  })
}

function resolveDestination(destination) {
  let value = String(destination ?? '').trim()
  if (!value) {
    const dir = path.join(os.homedir(), '.dsh', 'longstatus', 'downloads')
    return path.join(dir, 'download.bin')
  }
  if (value === '~') value = os.homedir()
  else if (value.startsWith('~/') || value.startsWith('~\\')) value = path.join(os.homedir(), value.slice(2))
  return path.resolve(value)
}

function defaultDestination(url) {
  let filename = 'download.bin'
  try {
    const pathname = new URL(url).pathname
    const base = path.posix.basename(pathname)
    if (base && base !== '/' && base !== '.') filename = decodeURIComponent(base)
  } catch {}
  return path.join(os.homedir(), '.dsh', 'longstatus', 'downloads', filename)
}

function normalizeHeaders(input) {
  const out = {}
  if (!input || typeof input !== 'object' || Array.isArray(input)) return out
  for (const [rawKey, rawValue] of Object.entries(input)) {
    if (!rawKey || rawValue === null || rawValue === undefined) continue
    const lower = rawKey.toLowerCase()
    // These are owned by the downloader itself.
    if (lower === 'host' || lower === 'content-length' || lower === 'range' || lower === 'if-range') continue
    out[String(rawKey)] = String(rawValue)
  }
  return out
}

function parseProxy(input) {
  const text = String(input ?? '').trim()
  if (!text) return null
  let parsed
  try {
    parsed = new URL(text)
  } catch {
    throw new Error('invalid proxy URL')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('unsupported proxy protocol (only http:// and https:// proxies are supported)')
  }
  const port = parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80
  let auth = null
  if (parsed.username || parsed.password) {
    const user = decodeURIComponent(parsed.username || '')
    const pass = decodeURIComponent(parsed.password || '')
    auth = 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64')
  }
  return {
    protocol: parsed.protocol,
    hostname: parsed.hostname,
    port,
    auth,
    display: `${parsed.protocol}//${parsed.hostname}:${port}`,
  }
}

function parseCookiePairs(input) {
  const out = []
  if (!input) return out
  if (typeof input === 'object' && !Array.isArray(input)) {
    for (const [name, value] of Object.entries(input)) {
      if (!name || value === null || value === undefined) continue
      out.push({ name: String(name).trim(), value: String(value) })
    }
    return out
  }
  if (typeof input === 'string') {
    for (const piece of input.split(';')) {
      const idx = piece.indexOf('=')
      if (idx <= 0) continue
      const name = piece.slice(0, idx).trim()
      const value = piece.slice(idx + 1).trim()
      if (name) out.push({ name, value })
    }
  }
  return out
}

function domainMatches(host, domain) {
  return host === domain || host.endsWith('.' + domain)
}

function pathMatches(pathname, cookiePath) {
  if (!cookiePath) return true
  if (pathname === cookiePath) return true
  const base = cookiePath.endsWith('/') ? cookiePath : cookiePath + '/'
  return pathname.startsWith(base)
}

function parseContentRange(value) {
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(String(value || '').trim())
  if (!match) return null
  return {
    start: Number(match[1]),
    end: Number(match[2]),
    total: match[3] === '*' ? null : Number(match[3]),
  }
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    const stream = createReadStream(filePath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

async function readSmall(stream, max = 256) {
  try {
    let out = ''
    for await (const chunk of stream) {
      out += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk)
      if (out.length >= max) break
    }
    return out.slice(0, max).replace(/\s+/g, ' ').trim()
  } catch {
    return ''
  }
}

export class DownloadJob {
  constructor({
    id,
    url,
    destination,
    expectedSha256 = null,
    maxAttempts = 3,
    retryBackoffMs = 1000,
    stallThresholdMs = 10000,
    requestTimeoutMs = 60000,
    headers = null,
    cookies = null,
    proxy = null,
    resume = true,
    onUpdate = null,
  }) {
    this.id = id
    this.url = String(url)
    this.destination = resolveDestination(destination || defaultDestination(url))
    this.filename = path.basename(this.destination)
    this.expectedSha256 = expectedSha256 ? String(expectedSha256).trim().toLowerCase() : null
    this.maxAttempts = Math.round(clampNumber(maxAttempts, 1, 20, 3))
    this.retryBackoffMs = Math.round(clampNumber(retryBackoffMs, 0, 60000, 1000))
    this.stallThresholdMs = Math.round(clampNumber(stallThresholdMs, 100, 600000, 10000))
    this.requestTimeoutMs = Math.round(clampNumber(requestTimeoutMs, 500, 3600000, 60000))
    this.customHeaders = normalizeHeaders(headers)
    this.proxy = parseProxy(proxy)
    this.resume = resume !== false
    this.partPath = this.destination + '.part'
    this.metaPath = this.destination + '.part.json'
    this.resumedFromBytes = 0
    this.rangeSupported = null
    this.etag = null
    this.lastModified = null
    this.cookieJar = []
    this._initCookies(cookies)
    this.onUpdate = typeof onUpdate === 'function' ? onUpdate : null

    this.state = 'pending' // pending -> running -> done | failed | canceled
    this.attempt = 0
    this.bytesReceived = 0
    this.totalBytes = 0
    this.error = null
    this.sha256 = null
    this.sha256Ok = null
    this.retrying = false
    this.stalled = false
    this.events = []
    this.samples = []
    this.createdAt = Date.now()
    this.startedAt = null
    this.finishedAt = null

    this._canceled = false
    this._abort = new AbortController()
    this._lastProgressAt = Date.now()
    this._lastSampleAt = 0
  }

  _initCookies(cookies) {
    let host = ''
    try {
      host = new URL(this.url).hostname.toLowerCase()
    } catch {}
    for (const pair of parseCookiePairs(cookies)) {
      this.cookieJar.push({ name: pair.name, value: pair.value, domain: host, path: '/', secure: false })
    }
  }

  _storeSetCookies(urlString, setCookies) {
    if (!setCookies) return
    let parsed
    try {
      parsed = new URL(urlString)
    } catch {
      return
    }
    const host = parsed.hostname.toLowerCase()
    const list = Array.isArray(setCookies) ? setCookies : [setCookies]
    for (const line of list) {
      const parts = String(line || '').split(';')
      const first = parts.shift() || ''
      const idx = first.indexOf('=')
      if (idx <= 0) continue
      const name = first.slice(0, idx).trim()
      const value = first.slice(idx + 1).trim()
      if (!name) continue
      let domain = host
      let cookiePath = '/'
      let secure = false
      for (const part of parts) {
        const eq = part.indexOf('=')
        const key = (eq === -1 ? part : part.slice(0, eq)).trim().toLowerCase()
        const val = eq === -1 ? '' : part.slice(eq + 1).trim()
        if (key === 'domain' && val) domain = val.replace(/^\./, '').toLowerCase()
        else if (key === 'path' && val.startsWith('/')) cookiePath = val
        else if (key === 'secure') secure = true
      }
      this.cookieJar = this.cookieJar.filter(
        (cookie) => !(cookie.name === name && cookie.domain === domain && cookie.path === cookiePath),
      )
      this.cookieJar.push({ name, value, domain, path: cookiePath, secure })
    }
    if (this.cookieJar.length > 300) this.cookieJar = this.cookieJar.slice(-300)
  }

  _cookieHeaderFor(urlString) {
    let parsed
    try {
      parsed = new URL(urlString)
    } catch {
      return ''
    }
    const host = parsed.hostname.toLowerCase()
    const pathname = parsed.pathname || '/'
    return this.cookieJar
      .filter(
        (cookie) =>
          domainMatches(host, cookie.domain) &&
          pathMatches(pathname, cookie.path) &&
          (!cookie.secure || parsed.protocol === 'https:'),
      )
      .map((cookie) => `${cookie.name}=${cookie.value}`)
      .join('; ')
  }

  start() {
    if (this.state !== 'pending') return this
    this.state = 'running'
    this.startedAt = Date.now()
    this._notify()
    this._run().catch((err) => {
      // Should be unreachable because _run catches internally; keep the job alive.
      this.error = String((err && err.message) || err)
      this.state = this._canceled ? 'canceled' : 'failed'
      this.finishedAt = Date.now()
      this._notify()
    })
    return this
  }

  cancel() {
    if (this.state === 'done' || this.state === 'failed' || this.state === 'canceled') return
    this._canceled = true
    this._abort.abort()
    this._notify()
  }

  _notify() {
    try {
      this.onUpdate?.(this)
    } catch {}
  }

  _emit(type, detail = '', attempt = this.attempt) {
    this.events.push({ type, t: Date.now(), attempt, detail: String(detail || '') })
    this._notify()
  }

  _recordProgress(now, received) {
    const wasStalled = this.stalled
    this.bytesReceived = received
    this._lastProgressAt = now
    if (wasStalled) {
      this.stalled = false
      this._emit('resumed', 'data resumed')
    }
    if (!this._lastSampleAt || now - this._lastSampleAt >= 150) {
      this._lastSampleAt = now
      this.samples.push({ t: now, bytes: received })
      const cutoff = now - 3000
      while (this.samples.length > 2 && this.samples[0].t < cutoff) this.samples.shift()
    }
    this._notify()
  }

  rate() {
    const now = Date.now()
    if (this.state !== 'running') return 0
    if (this.stalled) return 0
    if (now - this._lastProgressAt > 1500) return 0
    if (this.samples.length < 2) return 0
    const first = this.samples[0]
    const last = this.samples[this.samples.length - 1]
    const seconds = (last.t - first.t) / 1000
    if (seconds <= 0) return 0
    return Math.max(0, (last.bytes - first.bytes) / seconds)
  }

  _plainRequest(client, options, timeoutMs) {
    return new Promise((resolve, reject) => {
      let settled = false
      let req
      try {
        req = client.request(options, (res) => {
          if (settled) return
          settled = true
          resolve({ req, res })
        })
      } catch (err) {
        reject(err)
        return
      }
      req.on('error', (err) => {
        if (settled) return
        settled = true
        reject(err)
      })
      req.setTimeout(timeoutMs, () => {
        req.destroy(new Error(`request timeout after ${timeoutMs}ms`))
      })
      req.end()
    })
  }

  _connectTunnel(targetHost, targetPort, signal) {
    return new Promise((resolve, reject) => {
      const proxy = this.proxy
      const client = proxy.protocol === 'https:' ? https : http
      let settled = false
      let connectReq
      const onAbort = () => {
        try {
          connectReq?.destroy(new Error('canceled'))
        } catch {}
        finish(reject, new Error('canceled'))
      }
      const finish = (fn, value) => {
        if (settled) return
        settled = true
        signal?.removeEventListener('abort', onAbort)
        fn(value)
      }
      try {
        connectReq = client.request({
          hostname: proxy.hostname,
          port: proxy.port,
          method: 'CONNECT',
          path: `${targetHost}:${targetPort}`,
          headers: {
            Host: `${targetHost}:${targetPort}`,
            ...(proxy.auth ? { 'Proxy-Authorization': proxy.auth } : {}),
          },
          agent: false,
        })
      } catch (err) {
        reject(err)
        return
      }
      connectReq.setTimeout(this.requestTimeoutMs, () => {
        connectReq.destroy(new Error(`proxy CONNECT timeout after ${this.requestTimeoutMs}ms`))
      })
      connectReq.on('connect', (res, socket, head) => {
        if (res.statusCode !== 200) {
          socket.destroy()
          finish(reject, new Error(`proxy CONNECT failed: HTTP ${res.statusCode}`))
          return
        }
        if (head && head.length) socket.unshift(head)
        finish(resolve, socket)
      })
      connectReq.on('error', (err) => finish(reject, err))
      signal?.addEventListener('abort', onAbort, { once: true })
      connectReq.end()
    })
  }

  async _request(urlString, extraHeaders = {}) {
    let parsed
    try {
      parsed = new URL(urlString)
    } catch {
      throw new Error('invalid URL')
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`unsupported protocol: ${parsed.protocol}`)
    }
    const targetPort = parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80
    const headers = {
      'User-Agent': 'dsh-longstatus/0.3',
      Accept: '*/*',
      'Accept-Encoding': 'identity',
      ...this.customHeaders,
      ...extraHeaders,
    }
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === 'host') delete headers[key]
    }
    headers.Host = parsed.host
    const cookieHeader = this._cookieHeaderFor(parsed.href)
    if (cookieHeader) headers.Cookie = headers.Cookie ? `${cookieHeader}; ${headers.Cookie}` : cookieHeader
    const signal = this._abort.signal
    const timeoutMs = this.requestTimeoutMs

    if (!this.proxy) {
      const client = parsed.protocol === 'https:' ? https : http
      return this._plainRequest(
        client,
        {
          protocol: parsed.protocol,
          hostname: parsed.hostname,
          port: targetPort,
          path: (parsed.pathname || '/') + (parsed.search || ''),
          method: 'GET',
          headers,
          signal,
        },
        timeoutMs,
      )
    }

    const proxy = this.proxy
    if (parsed.protocol === 'http:') {
      const client = proxy.protocol === 'https:' ? https : http
      const proxyHeaders = { ...headers, Host: parsed.host }
      if (proxy.auth) proxyHeaders['Proxy-Authorization'] = proxy.auth
      return this._plainRequest(
        client,
        {
          protocol: proxy.protocol,
          hostname: proxy.hostname,
          port: proxy.port,
          path: parsed.href,
          method: 'GET',
          headers: proxyHeaders,
          signal,
        },
        timeoutMs,
      )
    }

    // HTTPS target through an HTTP(S) proxy: CONNECT then TLS inside the tunnel.
    const socket = await this._connectTunnel(parsed.hostname, targetPort, signal)
    const tlsSocket = tls.connect({ socket, servername: parsed.hostname, ALPNProtocols: ['http/1.1'] })
    await new Promise((resolve, reject) => {
      let settled = false
      const cleanup = () => {
        tlsSocket.removeListener('secureConnect', onSecure)
        tlsSocket.removeListener('error', onError)
        signal?.removeEventListener('abort', onAbort)
      }
      const onSecure = () => {
        if (settled) return
        settled = true
        cleanup()
        resolve()
      }
      const onError = (err) => {
        if (settled) return
        settled = true
        cleanup()
        reject(err)
      }
      const onAbort = () => {
        if (settled) return
        settled = true
        cleanup()
        try {
          tlsSocket.destroy()
        } catch {}
        reject(new Error('canceled'))
      }
      tlsSocket.once('secureConnect', onSecure)
      tlsSocket.once('error', onError)
      signal?.addEventListener('abort', onAbort, { once: true })
    })
    return this._plainRequest(
      https,
      {
        protocol: 'https:',
        hostname: parsed.hostname,
        port: targetPort,
        path: (parsed.pathname || '/') + (parsed.search || ''),
        method: 'GET',
        headers,
        agent: false,
        createConnection: () => tlsSocket,
        signal,
      },
      timeoutMs,
    )
  }

  async _downloadOnce() {
    await fsp.mkdir(path.dirname(this.destination), { recursive: true })
    let currentUrl = this.url
    let redirects = 0
    let req = null
    let fh = null
    let stallTimer = null

    let offset = 0
    let meta = null
    if (this.resume) {
      try {
        const stat = await fsp.stat(this.partPath)
        if (stat.isFile() && stat.size > 0) {
          const raw = await fsp.readFile(this.metaPath, 'utf8').catch(() => null)
          if (raw) {
            const parsed = JSON.parse(raw)
            if (parsed && parsed.url === this.url) {
              const total = Number(parsed.totalBytes || 0)
              if (!total || total >= stat.size) {
                meta = parsed
                offset = stat.size
              }
            }
          }
        }
      } catch {}
    }
    if (offset <= 0) {
      await fsp.rm(this.partPath, { force: true }).catch(() => {})
      await fsp.rm(this.metaPath, { force: true }).catch(() => {})
      offset = 0
      meta = null
      this.bytesReceived = 0
      this.totalBytes = 0
    } else {
      this.bytesReceived = offset
      this.totalBytes = Number(meta.totalBytes || 0)
      this.resumedFromBytes = offset
      this.rangeSupported = true
      this._emit('resume', `resumed from ${offset} bytes`)
    }
    this._lastProgressAt = Date.now()
    this._lastSampleAt = 0
    this.samples = []
    this.stalled = false

    try {
      for (;;) {
        if (this._canceled) return false
        const extraHeaders = {}
        if (offset > 0) {
          extraHeaders.Range = `bytes=${offset}-`
          const validator = meta?.etag || meta?.lastModified
          if (validator) extraHeaders['If-Range'] = validator
        }
        const response = await this._request(currentUrl, extraHeaders)
        req = response.req
        const res = response.res
        this._storeSetCookies(currentUrl, res.headers['set-cookie'])
        const status = res.statusCode || 0
        if ([301, 302, 303, 307, 308].includes(status)) {
          const location = res.headers.location
          res.resume()
          req = null
          if (this._canceled) return false
          if (!location) {
            this.error = 'redirect without location header'
            this._emit('http_error', this.error)
            return false
          }
          if (++redirects > MAX_REDIRECTS) {
            this.error = 'too many redirects'
            this._emit('http_error', this.error)
            return false
          }
          currentUrl = new URL(location, currentUrl).href
          continue
        }

        let rangeFallback = false
        if (offset > 0 && status === 200) {
          // Server ignored Range: restart from byte 0 on this response.
          rangeFallback = true
          this.rangeSupported = false
          offset = 0
          meta = null
          this.resumedFromBytes = 0
          this.bytesReceived = 0
          this.totalBytes = 0
          this._emit('resume', 'server ignored Range; restarting from 0')
          await fsp.rm(this.partPath, { force: true }).catch(() => {})
          await fsp.rm(this.metaPath, { force: true }).catch(() => {})
        } else if (offset > 0) {
          if (status === 416) {
            const body = await readSmall(res)
            this.error = `HTTP 416${body ? `: ${body}` : ''}`
            this._emit('http_error', this.error)
            await fsp.rm(this.partPath, { force: true }).catch(() => {})
            await fsp.rm(this.metaPath, { force: true }).catch(() => {})
            this.bytesReceived = 0
            this.totalBytes = 0
            this.resumedFromBytes = 0
            return false
          }
          if (status !== 206) {
            const body = await readSmall(res)
            this.error = `HTTP ${status}`
            this._emit('http_error', `HTTP ${status}${body ? `: ${body}` : ''}`)
            return false
          }
          const contentRange = parseContentRange(res.headers['content-range'])
          if (!contentRange || contentRange.start !== offset) {
            this.error = `invalid Content-Range for resume at byte ${offset}: ${res.headers['content-range'] || '(missing)'}`
            this._emit('disconnect', this.error)
            await fsp.rm(this.partPath, { force: true }).catch(() => {})
            await fsp.rm(this.metaPath, { force: true }).catch(() => {})
            this.bytesReceived = 0
            this.totalBytes = 0
            return false
          }
          const remainingLength = Number(res.headers['content-length'])
          this.totalBytes =
            (contentRange.total != null && contentRange.total > 0 ? contentRange.total : 0) ||
            (Number.isFinite(remainingLength) && remainingLength > 0 ? offset + remainingLength : 0) ||
            Number(meta?.totalBytes || 0)
          this.rangeSupported = true
        } else if (status !== 200) {
          const body = await readSmall(res)
          this.error = `HTTP ${status}`
          this._emit('http_error', `HTTP ${status}${body ? `: ${body}` : ''}`)
          return false
        } else {
          this.bytesReceived = 0
          const totalHeader = Number(res.headers['content-length'])
          this.totalBytes = Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : 0
          await fsp.rm(this.partPath, { force: true }).catch(() => {})
          await fsp.rm(this.metaPath, { force: true }).catch(() => {})
        }
        if (rangeFallback) {
          const totalHeader = Number(res.headers['content-length'])
          this.totalBytes = Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : 0
        }

        this._lastProgressAt = Date.now()
        this._lastSampleAt = 0
        this.samples = []
        this.stalled = false
        this._notify()

        if (this.resume) {
          const etag = res.headers.etag || meta?.etag || null
          const lastModified = res.headers['last-modified'] || meta?.lastModified || null
          this.etag = etag
          this.lastModified = lastModified
          meta = {
            url: this.url,
            totalBytes: this.totalBytes || 0,
            etag: etag || null,
            lastModified: lastModified || null,
          }
          await fsp.writeFile(this.metaPath, JSON.stringify(meta), 'utf8').catch(() => {})
        }

        stallTimer = setInterval(() => {
          if (this._canceled || this.state !== 'running') return
          const idle = Date.now() - this._lastProgressAt
          if (!this.stalled && idle >= this.stallThresholdMs) {
            this.stalled = true
            this._emit('stall', `no data for ${(idle / 1000).toFixed(2)}s`)
          }
          if (idle >= this.requestTimeoutMs) {
            req?.destroy(new Error(`request timeout after ${(idle / 1000).toFixed(1)}s without data`))
          }
        }, Math.max(50, Math.min(1000, Math.floor(Math.min(this.stallThresholdMs, this.requestTimeoutMs) / 4))))

        fh = await fsp.open(this.partPath, offset > 0 ? 'a' : 'w')
        let received = offset
        for await (const chunk of res) {
          if (this._canceled) throw new Error('canceled')
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
          await fh.write(buf)
          received += buf.length
          this._recordProgress(Date.now(), received)
        }
        await fh.close()
        fh = null
        if (stallTimer) clearInterval(stallTimer)
        stallTimer = null

        if (this._canceled) return false
        if (this.totalBytes && received < this.totalBytes) {
          this.error = `incomplete download: ${received}/${this.totalBytes} bytes`
          this._emit('disconnect', this.error)
          return false
        }
        this.bytesReceived = received

        const digest = await sha256File(this.partPath)
        this.sha256 = digest
        if (this.expectedSha256 && digest.toLowerCase() !== this.expectedSha256.toLowerCase()) {
          this.error = `sha256 mismatch: expected ${this.expectedSha256}, got ${digest}`
          this.sha256Ok = false
          this._emit('checksum_mismatch', this.error)
          await fsp.rm(this.partPath, { force: true }).catch(() => {})
          await fsp.rm(this.metaPath, { force: true }).catch(() => {})
          this.bytesReceived = 0
          this.totalBytes = 0
          this.resumedFromBytes = 0
          return false
        }
        this.sha256Ok = this.expectedSha256 ? true : null
        await fsp.rm(this.destination, { force: true }).catch(() => {})
        await fsp.rename(this.partPath, this.destination)
        await fsp.rm(this.metaPath, { force: true }).catch(() => {})
        return true
      }
    } catch (err) {
      if (this._canceled || (err && (err.name === 'AbortError' || /canceled/i.test(String(err.message || ''))))) {
        return false
      }
      this.error = String((err && err.message) || err)
      this._emit('disconnect', this.error)
      return false
    } finally {
      if (stallTimer) clearInterval(stallTimer)
      if (fh) {
        try {
          await fh.close()
        } catch {}
      }
      try {
        req?.destroy()
      } catch {}
    }
  }

  async _run() {
    try {
      for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
        if (this._canceled) break
        this.attempt = attempt
        this.retrying = false
        this.stalled = false
        this.error = null
        this.sha256 = null
        this.sha256Ok = null
        this.samples = []
        if (attempt > 1) this._emit('retry', `attempt ${attempt}/${this.maxAttempts}`, attempt)

        const ok = await this._downloadOnce()
        if (this._canceled) break
        if (ok) {
          this.state = 'done'
          this.finishedAt = Date.now()
          this._emit('success', this.expectedSha256 ? 'download complete and verified' : 'download complete', attempt)
          return
        }
        if (attempt >= this.maxAttempts) {
          this.state = 'failed'
          this.finishedAt = Date.now()
          this._emit('final_failure', this.error || 'download failed', attempt)
          return
        }
        this.retrying = true
        this._notify()
        await sleep(this.retryBackoffMs, this._abort.signal)
        this.retrying = false
      }
      if (this._canceled) {
        this.state = 'canceled'
        this.error = 'canceled'
      }
    } catch (err) {
      if (this._canceled) {
        this.state = 'canceled'
        this.error = 'canceled'
      } else {
        this.state = 'failed'
        this.error = String((err && err.message) || err)
        this.finishedAt = Date.now()
        this._emit('final_failure', this.error)
      }
    } finally {
      this.retrying = false
      this.stalled = false
      if (this.finishedAt == null && (this.state === 'done' || this.state === 'failed' || this.state === 'canceled')) {
        this.finishedAt = Date.now()
      }
      this._notify()
    }
  }

  snapshot() {
    const now = Date.now()
    let status
    let alert = null
    if (this.state === 'done') status = { code: 'done', label: '下载完成', tone: 'ok' }
    else if (this.state === 'failed') status = { code: 'failed', label: '下载失败', tone: 'error' }
    else if (this.state === 'canceled') status = { code: 'canceled', label: '已取消', tone: 'muted' }
    else if (this.state === 'pending') status = { code: 'pending', label: '等待中', tone: 'muted' }
    else if (this.stalled) status = { code: 'stalled', label: '进度停滞', tone: 'warn' }
    else if (this.retrying) status = { code: 'retrying', label: '重试中', tone: 'warn' }
    else status = { code: 'running', label: '下载中', tone: 'info' }

    if (this.state === 'failed' && this.error) alert = { tone: 'error', text: this.error }
    else if (this.state === 'canceled') alert = { tone: 'warn', text: '任务已取消' }
    else if (this.state === 'running' && this.stalled) {
      alert = {
        tone: 'warn',
        text: `已有 ${Math.max(0, (now - this._lastProgressAt) / 1000).toFixed(1)} 秒没有收到新数据，等待恢复`,
      }
    } else if (this.state === 'running' && this.retrying) {
      const nextAttempt = Math.min(this.attempt + 1, this.maxAttempts)
      alert = {
        tone: 'error',
        text: `上次尝试失败（${this.error || '未知错误'}），${(this.retryBackoffMs / 1000).toFixed(1)}s 后重试（第 ${nextAttempt}/${this.maxAttempts} 次）`,
      }
    }

    const rate = this.rate()
    const progress = this.totalBytes > 0 ? Math.max(0, Math.min(1, this.bytesReceived / this.totalBytes)) : null
    let etaSeconds = null
    if (this.state === 'done') etaSeconds = 0
    else if (this.state === 'running' && rate > 0 && this.totalBytes > 0) {
      etaSeconds = Math.ceil(Math.max(0, this.totalBytes - this.bytesReceived) / rate)
    }
    let etaText = '—'
    if (this.state === 'done') etaText = '完成'
    else if (this.state === 'failed') etaText = '—'
    else if (this.state === 'canceled') etaText = '—'
    else if (this.stalled) etaText = '等待恢复'
    else if (etaSeconds != null) etaText = `${etaSeconds} s`

    return {
      id: this.id,
      url: this.url,
      destination: this.destination,
      filename: this.filename,
      proxy: this.proxy ? this.proxy.display : null,
      resume: this.resume,
      resumedFromBytes: this.resumedFromBytes,
      rangeSupported: this.rangeSupported,
      headerNames: Object.keys(this.customHeaders),
      cookieCount: this.cookieJar.length,
      state: this.state,
      bytesReceived: this.bytesReceived,
      totalBytes: this.totalBytes,
      progress,
      speedBps: rate,
      speedText: rate > 0 ? `${(rate / MB).toFixed(2)} MB/s` : '0.00 MB/s',
      etaSeconds,
      etaText,
      attempt: this.attempt,
      maxAttempts: this.maxAttempts,
      attemptText: `第 ${Math.max(this.attempt, 1)}/${this.maxAttempts} 次`,
      status,
      alert,
      error: this.error,
      retrying: this.retrying,
      stalled: this.stalled,
      sha256: this.sha256,
      sha256Ok: this.sha256Ok,
      createdAt: this.createdAt,
      startedAt: this.startedAt,
      finishedAt: this.finishedAt,
      events: this.events.map((ev) => ({ ...ev })),
    }
  }
}

export class DownloadManager {
  constructor() {
    this.jobs = []
    this.byId = new Map()
    this.seen = new Map()
    this.sequence = 0
  }

  startDownload(options = {}) {
    const url = String(options.url ?? '').trim()
    if (!url) throw new Error('url is required')
    let destination = options.destination ? String(options.destination) : ''
    if (!destination) destination = defaultDestination(url)
    const id = `job_${Date.now().toString(36)}_${++this.sequence}`
    const job = new DownloadJob({
      id,
      url,
      destination,
      expectedSha256: options.expectedSha256 ?? options.expected_sha256 ?? null,
      maxAttempts: options.maxAttempts ?? options.max_attempts,
      retryBackoffMs: options.retryBackoffMs ?? options.retry_backoff_ms,
      stallThresholdMs: options.stallThresholdMs ?? options.stall_threshold_ms,
      requestTimeoutMs: options.requestTimeoutMs ?? options.request_timeout_ms,
      headers: options.headers,
      cookies: options.cookies,
      proxy: options.proxy ?? options.proxyUrl ?? options.proxy_url ?? null,
      resume: options.resume !== false,
    })
    this.jobs.push(job)
    this.byId.set(id, job)
    this.seen.set(id, 0)
    this._trim()
    job.start()
    return job
  }

  getJob(jobId) {
    const job = this.byId.get(String(jobId ?? '').trim())
    if (!job) throw new Error(`unknown job_id: ${jobId}`)
    return job
  }

  cancelDownload(jobId) {
    const job = this.getJob(jobId)
    job.cancel()
    return job
  }

  _trim() {
    if (this.jobs.length <= MAX_HISTORY) return
    const keep = []
    for (const job of this.jobs) {
      if (job.state === 'running' || job.state === 'pending') {
        keep.push(job)
        continue
      }
      if (keep.length < MAX_HISTORY) keep.push(job)
      else {
        this.byId.delete(job.id)
        this.seen.delete(job.id)
      }
    }
    this.jobs = keep.filter((job) => this.byId.has(job.id))
  }

  _deliverJob(job) {
    const seen = this.seen.get(job.id) || 0
    const newEvents = job.events.slice(seen)
    this.seen.set(job.id, job.events.length)
    const snap = job.snapshot()
    snap.newEvents = newEvents
    snap.needsUserUpdate = newEvents.some((ev) => USER_RELEVANT_EVENTS.has(ev.type))
    return snap
  }

  async waitDownload(jobId, seconds = 10) {
    const job = this.getJob(jobId)
    const timeoutMs = Math.round(clampNumber(seconds, 0, 60, 10) * 1000)
    const deadline = Date.now() + timeoutMs
    while (true) {
      const seen = this.seen.get(job.id) || 0
      if (job.events.length > seen || job.state === 'done' || job.state === 'failed' || job.state === 'canceled') break
      const remaining = deadline - Date.now()
      if (remaining <= 0) break
      await sleep(Math.min(100, remaining))
    }
    return this._deliverJob(job)
  }

  async waitAny(seconds = 10) {
    const timeoutMs = Math.round(clampNumber(seconds, 0, 60, 10) * 1000)
    const deadline = Date.now() + timeoutMs
    while (true) {
      const activeJobs = this.jobs.filter((job) => job.state === 'running' || job.state === 'pending')
      const hasNewEvents = this.jobs.some((job) => job.events.length > (this.seen.get(job.id) || 0))
      if (hasNewEvents || activeJobs.length === 0) break
      const remaining = deadline - Date.now()
      if (remaining <= 0) break
      await sleep(Math.min(100, remaining))
    }
    return this.checkAll()
  }

  checkDownload(jobId) {
    return this._deliverJob(this.getJob(jobId))
  }

  checkAll() {
    const jobs = this.jobs.map((job) => this._deliverJob(job))
    const needsUserUpdate = jobs.some((job) => job.needsUserUpdate)
    return { jobs, needsUserUpdate }
  }

  publicState() {
    const now = Date.now()
    const jobs = this.jobs.map((job) => job.snapshot())
    const running = jobs.filter((job) => job.state === 'running' || job.state === 'pending')
    const finished = jobs.filter((job) => ['done', 'failed', 'canceled'].includes(job.state))
    const succeeded = jobs.filter((job) => job.state === 'done').length
    const failed = jobs.filter((job) => job.state === 'failed').length
    const canceled = jobs.filter((job) => job.state === 'canceled').length
    const stalled = jobs.filter((job) => job.state === 'running' && job.stalled).length
    const totalBytes = jobs.reduce((sum, job) => sum + (job.totalBytes > 0 ? job.totalBytes : 0), 0)
    const receivedBytes = jobs.reduce((sum, job) => sum + (job.totalBytes > 0 ? job.bytesReceived : 0), 0)
    const percent = totalBytes > 0 ? Math.max(0, Math.min(1, receivedBytes / totalBytes)) : null
    const currentJob =
      jobs.find((job) => job.state === 'running' && (job.stalled || job.retrying)) ||
      jobs.find((job) => job.state === 'running') ||
      null
    const knownEtas = jobs
      .filter((job) => job.state === 'running' && job.etaSeconds != null)
      .map((job) => job.etaSeconds)
    const etaSeconds = running.length === 0 ? 0 : knownEtas.length > 0 ? Math.max(...knownEtas) : null
    const faultCount = jobs.reduce(
      (sum, job) => sum + job.events.filter((ev) => FAULT_EVENT_TYPES.has(ev.type)).length,
      0,
    )
    const events = []
    for (const job of jobs) {
      for (const ev of job.events) {
        events.push({ ...ev, jobId: job.id, jobName: job.filename })
      }
    }
    events.sort((a, b) => a.t - b.t)
    return {
      updatedAt: now,
      summary: {
        total: jobs.length,
        finished: finished.length,
        succeeded,
        failed,
        canceled,
        running: running.length,
        stalled,
        faultCount,
        totalBytes,
        receivedBytes,
        percent,
        currentJobId: currentJob ? currentJob.id : null,
        etaSeconds,
      },
      jobs,
      events: events.slice(-200),
    }
  }

  dispose() {
    for (const job of this.jobs) {
      if (job.state === 'running' || job.state === 'pending') job.cancel()
    }
  }
}

export { FAULT_EVENT_TYPES, MB }
