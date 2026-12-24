// LongStatus download manager: real HTTP(S) downloads with retries, stall
// detection, checksum verification, and structured progress/event state.
import http from 'node:http'
import https from 'node:https'
import crypto from 'node:crypto'
import path from 'node:path'
import os from 'node:os'
import { promises as fsp } from 'node:fs'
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

  async _request(urlString) {
    let parsed
    try {
      parsed = new URL(urlString)
    } catch {
      throw new Error('invalid URL')
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`unsupported protocol: ${parsed.protocol}`)
    }
    const client = parsed.protocol === 'https:' ? https : http
    return new Promise((resolve, reject) => {
      let settled = false
      const fail = (err) => {
        if (settled) return
        settled = true
        reject(err)
      }
      const ok = (value) => {
        if (settled) return
        settled = true
        resolve(value)
      }
      const req = client.request(
        parsed,
        {
          method: 'GET',
          headers: { 'User-Agent': 'dsh-longstatus/0.2', Accept: '*/*' },
          signal: this._abort.signal,
        },
        (res) => ok({ req, res }),
      )
      req.on('error', fail)
      req.setTimeout(this.requestTimeoutMs, () => {
        req.destroy(new Error(`request timeout after ${this.requestTimeoutMs}ms`))
      })
      req.end()
    })
  }

  async _downloadOnce() {
    const partPath = this.destination + '.part'
    await fsp.mkdir(path.dirname(this.destination), { recursive: true })
    let currentUrl = this.url
    let redirects = 0
    let req = null
    let res = null
    let stallTimer = null
    let stalled = false
    let fh = null
    try {
      for (;;) {
        if (this._canceled) return false
        const response = await this._request(currentUrl)
        req = response.req
        res = response.res
        const status = res.statusCode || 0
        if ([301, 302, 303, 307, 308].includes(status)) {
          const location = res.headers.location
          res.resume()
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
        if (status !== 200) {
          const body = await readSmall(res)
          this.error = `HTTP ${status}`
          this._emit('http_error', `HTTP ${status}${body ? `: ${body}` : ''}`)
          return false
        }
        break
      }

      const totalHeader = Number(res.headers['content-length'])
      this.totalBytes = Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : 0
      this._lastProgressAt = Date.now()
      this._lastSampleAt = 0
      this.samples = []

      stallTimer = setInterval(() => {
        if (this._canceled || this.state !== 'running') return
        const idle = Date.now() - this._lastProgressAt
        if (!stalled && idle >= this.stallThresholdMs) {
          stalled = true
          this.stalled = true
          this._emit('stall', `no data for ${(idle / 1000).toFixed(2)}s`)
        }
        if (idle >= this.requestTimeoutMs) {
          req?.destroy(new Error(`request timeout after ${(idle / 1000).toFixed(1)}s without data`))
        }
      }, Math.max(50, Math.min(1000, Math.floor(Math.min(this.stallThresholdMs, this.requestTimeoutMs) / 4))))

      const hash = crypto.createHash('sha256')
      let received = 0
      fh = await fsp.open(partPath, 'w')
      for await (const chunk of res) {
        if (this._canceled) throw new Error('canceled')
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        await fh.write(buf)
        hash.update(buf)
        received += buf.length
        this._recordProgress(Date.now(), received)
      }
      await fh.close()
      fh = null
      clearInterval(stallTimer)
      stallTimer = null

      if (this._canceled) {
        await fsp.rm(partPath, { force: true }).catch(() => {})
        return false
      }
      if (this.totalBytes && received < this.totalBytes) {
        this.error = `incomplete download: ${received}/${this.totalBytes} bytes`
        this._emit('disconnect', this.error)
        await fsp.rm(partPath, { force: true }).catch(() => {})
        return false
      }

      const digest = hash.digest('hex')
      this.sha256 = digest
      if (this.expectedSha256 && digest.toLowerCase() !== this.expectedSha256.toLowerCase()) {
        this.error = `sha256 mismatch: expected ${this.expectedSha256}, got ${digest}`
        this.sha256Ok = false
        this._emit('checksum_mismatch', this.error)
        await fsp.rm(partPath, { force: true }).catch(() => {})
        return false
      }
      this.sha256Ok = this.expectedSha256 ? true : null
      await fsp.rm(this.destination, { force: true }).catch(() => {})
      await fsp.rename(partPath, this.destination)
      return true
    } catch (err) {
      if (this._canceled || (err && (err.name === 'AbortError' || /canceled/i.test(String(err.message || ''))))) {
        await fsp.rm(partPath, { force: true }).catch(() => {})
        return false
      }
      this.error = String((err && err.message) || err)
      this._emit('disconnect', this.error)
      await fsp.rm(partPath, { force: true }).catch(() => {})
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
        this.bytesReceived = 0
        this.totalBytes = 0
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
