import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import crypto from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { promises as fsp } from 'node:fs'

import { DownloadManager } from '../lib/downloads.js'

// Local self-signed fixture for HTTPS/CONNECT tests only.
const TEST_KEY = `-----BEGIN PRIVATE KEY-----
MIIEvAIBADANBgkqhkiG9w0BAQEFAASCBKYwggSiAgEAAoIBAQDSQvANPKl/SMdj
dpG38Zd6B/lQ3AjZPgcddaqrqo3sG8PK6/uMSySW/rxOWRFbSlA/Edm7eOygh4tp
VlKPSry/AEHMbNgJGLP7kqrtzMqJd7wl3A1AzPqOiC+z8yw34YO7Jwdz7hTG1MNd
OE3Ne2AwJh7x9MfxNBhyW8bczjRvRziGwE3O33as2yf0nKjecuw5ypOqXTDYlMjm
W1Tzf+MVb+HRC6ZZ7EDMVM0XcWXTpuAtZi0eP/x+Bp8C+3QZsnEaZNxv2uuebhfr
OL1pwan5uCMIc+z5xa5s8o0+AFHPK1zn7pMs4kVrUMo8wCd571O5g3BacsqkgHML
5N8GrOzfAgMBAAECggEADJOUaDZIrSRdSMW+0ZHRzarMbtm6bcQYCNsQ6lO5SXYf
r/ONiEa2WZHDEayiLSO0yRD4RQ5mmPOCkzpmlcuSnpoVVXTtNx4TJekP8Elfk/ll
d55B7K5WDlB3CfxxmKYUiw06lOSYuYvgY6MKhE/s4PRmxXIuw26qR6zVqD9tQ3qT
VLlmfhasUOJEDukm2OrpnkHmOUgi7BbgN/mDzDPNra/wf9FsJyyfYumKpodYH7XZ
W/B53dZ1e8dmNF2VairHZAZMfaYAi5BxYJDmSk+P6KKQVr60Ks93npcDK9sAnXwf
1oejNv+Qs6LnvC9e0mmAc+m7ly5eNaQzLWFsoHoRgQKBgQDsD595x+Lm6BqQPR0a
+GepNxT0a5fn3GzdMRJPFH7P7Fva0D5AOacLt0EkSg/zSeSvIxQBM7Z87P9N7gU/
HI5WF30bE6cG9rbBGpXjGLXQB3qn/tFe3daYgxuygALa2hIvqOtjsXJOMaExZPBW
WRwS3fUwmTMPTOYLQ87JA+Q9WwKBgQDkBXKkhI82dW7EkhBrSCZDdOVlC62AFq70
JHQjzL6Z2t3Po65QqqstzGVSEjax0PGqIbYaQ1UJWM7DQJmeBHFTg5QhO6XnsALF
gh6/dkfJvMn0rsqX78+UeRRjb7301fbetJkDr4AuZVYJwFwoyIKb7r5YxdK12xpa
GD4u9tpRzQKBgGiKFqbYxXxap4De/6e1ADso4IfJqjENJczi8WfB/NLZqmgBtr+8
iGSg2CFZBy1HuRVyZGaP3y39yqZZVUt4uvQXXNkD4AEuewqTWnOCuumQlloVd+Ua
OvG5hieLlzgSQOGIXg39RFCqm+cC+4hR2CPm1bGa9si81leAxO+yYH5nAoGAcBTV
c1TNaIF0vx7k/zbpyAKvt2l0ESAVQ2CfzfEYR1wz55qXVoNtvQdZTmwxglooT+5e
Kq6qH/wNNiCM4gVhByIIMAW32RjFY/w/zPEA/ILV6nX4k5KHQH37rZ0BjFWYEYRI
Km2b3jJlhkmNg2Z7/NXvroceudFHNL3x4vfn/IkCgYAVi3WKIQZS+cbEasiZFqup
LRPDD4ZgsABeXJI3aRDrNNl/I2wP94CQvjb+CP3Lym0dncsK/72UoGZhT7JArQAl
4rdKt1UlgEtJMmRYVg7QCoxOw82kSx9I/002+GxqwdJbFC51c9AzgHzL6RhvF25Q
7ioKxoYFI7+HMjpFSBHSQw==
-----END PRIVATE KEY-----
`
const TEST_CERT = `-----BEGIN CERTIFICATE-----
MIIDJTCCAg2gAwIBAgIUKbFSntbbiJqBg9Cvoc9E370VygIwDQYJKoZIhvcNAQEL
BQAwFDESMBAGA1UEAwwJbG9jYWxob3N0MB4XDTI2MTIyNDA2NDE1M1oXDTM2MTIy
MTA2NDE1M1owFDESMBAGA1UEAwwJbG9jYWxob3N0MIIBIjANBgkqhkiG9w0BAQEF
AAOCAQ8AMIIBCgKCAQEA0kLwDTypf0jHY3aRt/GXegf5UNwI2T4HHXWqq6qN7BvD
yuv7jEsklv68TlkRW0pQPxHZu3jsoIeLaVZSj0q8vwBBzGzYCRiz+5Kq7czKiXe8
JdwNQMz6jogvs/MsN+GDuycHc+4UxtTDXThNzXtgMCYe8fTH8TQYclvG3M40b0c4
hsBNzt92rNsn9Jyo3nLsOcqTql0w2JTI5ltU83/jFW/h0QumWexAzFTNF3Fl06bg
LWYtHj/8fgafAvt0GbJxGmTcb9rrnm4X6zi9acGp+bgjCHPs+cWubPKNPgBRzytc
5+6TLOJFa1DKPMAnee9TuYNwWnLKpIBzC+TfBqzs3wIDAQABo28wbTAdBgNVHQ4E
FgQUBiFvPL7IsJb5fzHqoTmWkH76YJEwHwYDVR0jBBgwFoAUBiFvPL7IsJb5fzHq
oTmWkH76YJEwDwYDVR0TAQH/BAUwAwEB/zAaBgNVHREEEzARgglsb2NhbGhvc3SH
BH8AAAEwDQYJKoZIhvcNAQELBQADggEBACHu4QRP8Nf2KgHc0uAkvYq3dFQt/wAc
lrlywUpTFIugVLxUlKPtMzNc7EuE3wOiwSJW+cg9mm6nmGt+nH1QY1OiuPxz8un+
kXFqDR+lYv1s44hOeR03k0CR5oDA8heM9LWcpqjJwNDh/w4Z6MxrM9ApAbXihLyT
K9h3WGifm+JHuYpPMwiykqU7ScmOQgwN8W+/ZNk/WZ13GVZcfPzDnhvECuD02m61
O8mE6j+h8DTzOwQEww136drkqbq6fCoX0KPvOUeeJxzNVWKBr+q+WmlRtmOwU6Eb
lIhQhShbpBP1fWuYjFRKe/5EkeX/hSpsxbgL+YZFvL9gZ+PDXZ0P3Ww=
-----END CERTIFICATE-----
`

// Only this test file talks to the local self-signed HTTPS fixture.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex')

function makeBody(size, seed = 17) {
  const body = Buffer.alloc(size)
  for (let i = 0; i < size; i += 1) body[i] = (i * seed + 11) % 256
  return body
}

async function listen(server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return server.address().port
}

async function closeServer(server) {
  try {
    server.closeAllConnections?.()
  } catch {}
  await new Promise((resolve) => server.close(resolve))
}

async function waitDone(manager, jobId, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs
  const newEvents = []
  let snap = null
  while (Date.now() < deadline) {
    snap = await manager.waitDownload(jobId, 0.2)
    newEvents.push(...(snap.newEvents || []))
    if (['done', 'failed', 'canceled'].includes(snap.state)) break
  }
  return { snap, newEvents }
}

async function waitForFile(filePath, minSize = 1, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const stat = await fsp.stat(filePath)
      if (stat.size >= minSize) return stat.size
    } catch {}
    await sleep(20)
  }
  throw new Error(`timed out waiting for ${filePath} to reach ${minSize} bytes`)
}

test('custom headers, initial cookies and Set-Cookie across redirects', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'longstatus-transport-'))
  const seen = []
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://fixture')
    seen.push({ path: url.pathname, headers: req.headers })
    if (url.pathname === '/auth') {
      if (req.headers.authorization !== 'Bearer secret' || req.headers['x-test'] !== 'yes') {
        res.writeHead(401, { 'Content-Length': '4' })
        res.end('nope')
        return
      }
      const body = Buffer.from('authenticated')
      res.writeHead(200, { 'Content-Length': String(body.length) })
      res.end(body)
      return
    }
    if (url.pathname === '/cookie-start') {
      res.writeHead(302, {
        Location: '/cookie-echo',
        'Set-Cookie': ['sid=abc; Path=/', 'theme=dark; Path=/'],
      })
      res.end()
      return
    }
    if (url.pathname === '/cookie-echo') {
      const body = Buffer.from(req.headers.cookie || '')
      res.writeHead(200, { 'Content-Length': String(body.length), 'Content-Type': 'text/plain' })
      res.end(body)
      return
    }
    res.writeHead(404, { 'Content-Length': '0' })
    res.end()
  })
  const port = await listen(server)
  const base = `http://127.0.0.1:${port}`
  const manager = new DownloadManager()
  try {
    const authJob = manager.startDownload({
      url: `${base}/auth`,
      destination: path.join(dir, 'auth.txt'),
      headers: { Authorization: 'Bearer secret', 'X-Test': 'yes', Host: 'evil.example', Range: 'bytes=5-' },
    })
    const authResult = await waitDone(manager, authJob.id)
    assert.equal(authResult.snap.state, 'done')
    assert.equal(await fsp.readFile(path.join(dir, 'auth.txt'), 'utf8'), 'authenticated')
    const authSeen = seen.find((entry) => entry.path === '/auth')
    assert.equal(authSeen.headers.authorization, 'Bearer secret')
    assert.equal(authSeen.headers['x-test'], 'yes')
    assert.equal(authSeen.headers.host, `127.0.0.1:${port}`) // Host/Range are managed by downloader
    assert.equal(authSeen.headers.range, undefined)

    const initialCookieJob = manager.startDownload({
      url: `${base}/cookie-echo`,
      destination: path.join(dir, 'cookie-initial.txt'),
      cookies: 'init=1; theme=light',
    })
    const initialCookieResult = await waitDone(manager, initialCookieJob.id)
    assert.equal(initialCookieResult.snap.state, 'done')
    const initialCookieBody = await fsp.readFile(path.join(dir, 'cookie-initial.txt'), 'utf8')
    assert.match(initialCookieBody, /init=1/)
    assert.match(initialCookieBody, /theme=light/)

    const redirectJob = manager.startDownload({
      url: `${base}/cookie-start`,
      destination: path.join(dir, 'cookie-redirect.txt'),
      cookies: 'init=1',
    })
    const redirectResult = await waitDone(manager, redirectJob.id)
    assert.equal(redirectResult.snap.state, 'done')
    const redirectBody = await fsp.readFile(path.join(dir, 'cookie-redirect.txt'), 'utf8')
    assert.match(redirectBody, /init=1/)
    assert.match(redirectBody, /sid=abc/)
    assert.match(redirectBody, /theme=dark/)
    assert.ok(redirectResult.snap.cookieCount >= 2)
  } finally {
    manager.dispose()
    await closeServer(server)
    await fsp.rm(dir, { recursive: true, force: true })
  }
})

test('resume within a job after a dropped connection uses Range and validates SHA-256', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'longstatus-transport-'))
  const body = makeBody(100 * 1024)
  const ranges = []
  let first = true
  const server = http.createServer((req, res) => {
    const header = req.headers.range || null
    const match = /^bytes=(\d+)-$/.exec(header || '')
    const start = match ? Number(match[1]) : 0
    ranges.push({ header, start })
    if (first) {
      first = false
      res.writeHead(200, { 'Content-Length': String(body.length), ETag: '"v1"' })
      res.write(body.subarray(0, 32 * 1024))
      setTimeout(() => res.destroy(), 120)
      return
    }
    if (match) {
      res.writeHead(206, {
        'Content-Length': String(body.length - start),
        'Content-Range': `bytes ${start}-${body.length - 1}/${body.length}`,
        ETag: '"v1"',
      })
      res.end(body.subarray(start))
      return
    }
    res.writeHead(200, { 'Content-Length': String(body.length), ETag: '"v1"' })
    res.end(body)
  })
  const port = await listen(server)
  const manager = new DownloadManager()
  try {
    const destination = path.join(dir, 'resumed.bin')
    const job = manager.startDownload({
      url: `http://127.0.0.1:${port}/flaky`,
      destination,
      retryBackoffMs: 30,
      expectedSha256: sha256(body),
    })
    const { snap, newEvents } = await waitDone(manager, job.id)
    assert.equal(snap.state, 'done')
    assert.equal(snap.attempt, 2)
    assert.equal(snap.sha256Ok, true)
    assert.ok(snap.resumedFromBytes > 0)
    assert.equal(snap.rangeSupported, true)
    assert.ok(ranges.length >= 2)
    assert.ok(ranges[1].start > 0)
    assert.match(ranges[1].header, /^bytes=\d+-$/)
    assert.deepEqual(await fsp.readFile(destination), body)
    const types = newEvents.map((ev) => ev.type)
    assert.ok(types.includes('disconnect'))
    assert.ok(types.includes('resume'))
    assert.ok(types.includes('success'))
    await assert.rejects(() => fsp.stat(destination + '.part'))
    await assert.rejects(() => fsp.stat(destination + '.part.json'))
  } finally {
    manager.dispose()
    await closeServer(server)
    await fsp.rm(dir, { recursive: true, force: true })
  }
})

async function runResumeAcrossJobs(mode) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'longstatus-transport-'))
  const body = makeBody(512 * 1024, 29)
  const rangeHeaders = []
  const slowStream = (req, res) => {
    let offset = 0
    const timer = setInterval(() => {
      if (res.destroyed) {
        clearInterval(timer)
        return
      }
      if (offset >= body.length) {
        clearInterval(timer)
        res.end()
        return
      }
      res.write(body.subarray(offset, offset + 16 * 1024))
      offset += 16 * 1024
    }, 30)
    req.on('close', () => clearInterval(timer))
  }
  const server = http.createServer((req, res) => {
    const header = req.headers.range || null
    rangeHeaders.push({ header, ifRange: req.headers['if-range'] || null })
    if (mode === 'ignore-range') {
      res.writeHead(200, { 'Content-Length': String(body.length), ETag: '"v1"' })
      if (header) {
        // The second job asks for Range, but this server ignores it and sends a full 200.
        res.end(body)
        return
      }
      slowStream(req, res)
      return
    }
    const match = /^bytes=(\d+)-$/.exec(header || '')
    if (match) {
      const start = Number(match[1])
      res.writeHead(206, {
        'Content-Length': String(body.length - start),
        'Content-Range': `bytes ${start}-${body.length - 1}/${body.length}`,
        ETag: '"v1"',
      })
      res.end(body.subarray(start))
      return
    }
    res.writeHead(200, { 'Content-Length': String(body.length), ETag: '"v1"' })
    slowStream(req, res)
  })
  const port = await listen(server)
  const url = `http://127.0.0.1:${port}/${mode}`
  const destination = path.join(dir, 'resume.bin')
  const firstManager = new DownloadManager()
  const secondManager = new DownloadManager()
  try {
    const firstJob = firstManager.startDownload({ url, destination })
    const partialSize = await waitForFile(destination + '.part', 48 * 1024)
    firstManager.cancelDownload(firstJob.id)
    const firstResult = await waitDone(firstManager, firstJob.id)
    assert.equal(firstResult.snap.state, 'canceled')
    await assert.rejects(() => fsp.stat(destination))
    assert.ok(partialSize > 0)

    firstManager.dispose()
    const secondJob = secondManager.startDownload({ url, destination })
    const result = await waitDone(secondManager, secondJob.id)
    assert.equal(result.snap.state, 'done')
    assert.deepEqual(await fsp.readFile(destination), body)
    const firstRange = rangeHeaders.find((entry) => entry.header)
    assert.ok(firstRange, 'second job should send a Range header')
    assert.match(firstRange.header, /^bytes=\d+-$/)
    const types = result.newEvents.map((ev) => ev.type)
    assert.ok(types.includes('resume'))
    if (mode === 'ignore-range') {
      assert.equal(result.snap.rangeSupported, false)
      assert.equal(result.snap.resumedFromBytes, 0)
      assert.ok(result.newEvents.some((ev) => ev.type === 'resume' && /ignored Range/.test(ev.detail)))
    } else {
      assert.equal(result.snap.rangeSupported, true)
      assert.ok(result.snap.resumedFromBytes > 0)
    }
  } finally {
    firstManager.dispose()
    secondManager.dispose()
    await closeServer(server)
    await fsp.rm(dir, { recursive: true, force: true })
  }
}

test('resume across jobs after cancel (Range supported server)', async () => {
  await runResumeAcrossJobs('range')
})

test('resume falls back to a fresh 200 response when the server ignores Range', async () => {
  await runResumeAcrossJobs('ignore-range')
})

function startProxy() {
  const log = { requests: [], connects: [] }
  const sockets = new Set()
  const server = http.createServer((req, res) => {
    let target
    try {
      target = new URL(req.url)
    } catch {
      res.writeHead(400)
      res.end('bad proxy request')
      return
    }
    log.requests.push({ url: target.href, auth: req.headers['proxy-authorization'] || null, host: req.headers.host || null })
    const headers = { ...req.headers }
    delete headers['proxy-authorization']
    delete headers['proxy-connection']
    const upstream = http.request(
      {
        hostname: target.hostname,
        port: target.port || 80,
        method: req.method,
        path: target.pathname + target.search,
        headers,
      },
      (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers)
        upstreamRes.pipe(res)
      },
    )
    upstream.on('error', (err) => {
      if (!res.headersSent) res.writeHead(502)
      res.end(String(err.message))
    })
    req.pipe(upstream)
  })
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  server.on('connect', (req, socket, head) => {
    const [host, portText] = String(req.url).split(':')
    const port = Number(portText) || 443
    log.connects.push({ url: req.url, auth: req.headers['proxy-authorization'] || null })
    const target = net.connect(port, host, () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (head && head.length) target.write(head)
      target.pipe(socket)
      socket.pipe(target)
    })
    target.on('error', () => {
      try {
        socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n')
      } catch {}
    })
    socket.on('error', () => target.destroy())
  })
  return { server, log, sockets }
}

test('HTTP proxy with auth works for http:// targets', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'longstatus-proxy-'))
  const body = makeBody(16 * 1024, 5)
  const targetServer = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Length': String(body.length) })
    res.end(body)
  })
  const targetPort = await listen(targetServer)
  const proxy = startProxy()
  const proxyPort = await listen(proxy.server)
  const manager = new DownloadManager()
  try {
    const job = manager.startDownload({
      url: `http://127.0.0.1:${targetPort}/file.bin`,
      destination: path.join(dir, 'via-proxy.bin'),
      proxy: `http://user:pass@127.0.0.1:${proxyPort}`,
    })
    const { snap } = await waitDone(manager, job.id)
    assert.equal(snap.state, 'done')
    assert.deepEqual(await fsp.readFile(path.join(dir, 'via-proxy.bin')), body)
    assert.equal(snap.proxy, `http://127.0.0.1:${proxyPort}`)
    assert.equal(proxy.log.requests.length, 1)
    assert.equal(proxy.log.requests[0].auth, 'Basic ' + Buffer.from('user:pass').toString('base64'))
    assert.equal(proxy.log.requests[0].url, `http://127.0.0.1:${targetPort}/file.bin`)
  } finally {
    manager.dispose()
    for (const socket of proxy.sockets) socket.destroy()
    await closeServer(proxy.server)
    await closeServer(targetServer)
    await fsp.rm(dir, { recursive: true, force: true })
  }
})

test('HTTP proxy CONNECT tunnel works for https:// targets', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'longstatus-proxy-'))
  const body = makeBody(16 * 1024, 7)
  const targetServer = https.createServer({ key: TEST_KEY, cert: TEST_CERT }, (req, res) => {
    res.writeHead(200, { 'Content-Length': String(body.length) })
    res.end(body)
  })
  const targetPort = await listen(targetServer)
  const proxy = startProxy()
  const proxyPort = await listen(proxy.server)
  const manager = new DownloadManager()
  try {
    const job = manager.startDownload({
      url: `https://127.0.0.1:${targetPort}/secure.bin`,
      destination: path.join(dir, 'via-connect.bin'),
      proxy: `http://user:pass@127.0.0.1:${proxyPort}`,
    })
    const { snap } = await waitDone(manager, job.id)
    assert.equal(snap.state, 'done', `job failed: ${snap.error || 'unknown'}`)
    assert.deepEqual(await fsp.readFile(path.join(dir, 'via-connect.bin')), body)
    assert.equal(snap.proxy, `http://127.0.0.1:${proxyPort}`)
    assert.equal(proxy.log.connects.length, 1)
    assert.equal(proxy.log.connects[0].url, `127.0.0.1:${targetPort}`)
    assert.equal(proxy.log.connects[0].auth, 'Basic ' + Buffer.from('user:pass').toString('base64'))
  } finally {
    manager.dispose()
    for (const socket of proxy.sockets) socket.destroy()
    await closeServer(proxy.server)
    await closeServer(targetServer)
    await fsp.rm(dir, { recursive: true, force: true })
  }
})

test('invalid proxy URL is rejected at job creation', () => {
  const manager = new DownloadManager()
  assert.throws(() => manager.startDownload({ url: 'http://example.test/a', proxy: 'socks5://127.0.0.1:1080' }), /proxy/i)
  assert.throws(() => manager.startDownload({ url: 'http://example.test/a', proxy: 'not a url' }), /proxy/i)
  manager.dispose()
})
