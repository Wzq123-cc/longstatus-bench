import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import crypto from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { promises as fsp } from 'node:fs'

import { DownloadManager } from '../lib/downloads.js'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex')

function makeFixtureServer() {
  const okBody = Buffer.alloc(64 * 1024, 7)
  const retryBody = Buffer.alloc(32 * 1024, 3)
  const stallBody = Buffer.alloc(96 * 1024, 5)
  const badBody = Buffer.alloc(16 * 1024, 9)
  const slowBody = Buffer.alloc(256 * 1024, 11)
  let retryCount = 0
  let hashCount = 0
  let slowOpen = 0

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    if (url.pathname === '/ok') {
      res.writeHead(200, { 'Content-Length': String(okBody.length) })
      res.end(okBody)
      return
    }
    if (url.pathname === '/redirect') {
      res.writeHead(302, { Location: '/ok' })
      res.end()
      return
    }
    if (url.pathname === '/retry') {
      retryCount += 1
      if (retryCount === 1) {
        res.writeHead(503, { 'Content-Type': 'text/plain' })
        res.end('busy')
        return
      }
      res.writeHead(200, { 'Content-Length': String(retryBody.length) })
      res.end(retryBody)
      return
    }
    if (url.pathname === '/stall') {
      res.writeHead(200, { 'Content-Length': String(stallBody.length) })
      res.write(stallBody.subarray(0, 32 * 1024))
      setTimeout(() => res.end(stallBody.subarray(32 * 1024)), 350)
      return
    }
    if (url.pathname === '/badhash') {
      hashCount += 1
      res.writeHead(200, { 'Content-Length': String(badBody.length) })
      res.end(hashCount === 1 ? Buffer.alloc(badBody.length, 1) : badBody)
      return
    }
    if (url.pathname === '/missing') {
      res.writeHead(404, { 'Content-Type': 'text/plain' })
      res.end('not found')
      return
    }
    if (url.pathname === '/slow') {
      slowOpen += 1
      res.writeHead(200, { 'Content-Length': String(slowBody.length) })
      let offset = 0
      const timer = setInterval(() => {
        if (offset >= slowBody.length || res.destroyed) {
          clearInterval(timer)
          if (!res.destroyed) res.end()
          return
        }
        res.write(slowBody.subarray(offset, offset + 16 * 1024))
        offset += 16 * 1024
      }, 30)
      req.on('close', () => clearInterval(timer))
      return
    }
    res.writeHead(404)
    res.end('unknown')
  })

  return {
    server,
    okBody,
    retryBody,
    stallBody,
    badBody,
    slowBody,
    stats: () => ({ retryCount, hashCount, slowOpen }),
  }
}

async function waitDone(manager, jobId, timeoutMs = 6000) {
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

test('download manager: real downloads, retry, stall, redirect, checksum and failure', async () => {
  const fixture = makeFixtureServer()
  await new Promise((resolve) => fixture.server.listen(0, '127.0.0.1', resolve))
  const port = fixture.server.address().port
  const base = `http://127.0.0.1:${port}`
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'longstatus-plugin-test-'))
  const manager = new DownloadManager()
  try {
    const ok = manager.startDownload({ url: `${base}/ok`, destination: path.join(dir, 'ok.bin') })
    const redirect = manager.startDownload({ url: `${base}/redirect`, destination: path.join(dir, 'redirect.bin') })
    const retry = manager.startDownload({
      url: `${base}/retry`,
      destination: path.join(dir, 'retry.bin'),
      retryBackoffMs: 10,
    })
    const stall = manager.startDownload({
      url: `${base}/stall`,
      destination: path.join(dir, 'stall.bin'),
      stallThresholdMs: 120,
      requestTimeoutMs: 3000,
    })
    const badhash = manager.startDownload({
      url: `${base}/badhash`,
      destination: path.join(dir, 'bad.bin'),
      expectedSha256: sha256(fixture.badBody),
      retryBackoffMs: 10,
    })
    const missing = manager.startDownload({
      url: `${base}/missing`,
      destination: path.join(dir, 'missing.bin'),
      maxAttempts: 1,
    })

    const okResult = await waitDone(manager, ok.id)
    assert.equal(okResult.snap.state, 'done')
    assert.equal(okResult.snap.bytesReceived, fixture.okBody.length)
    assert.equal(okResult.snap.progress, 1)
    assert.equal(okResult.snap.sha256, sha256(fixture.okBody))
    assert.deepEqual(await fsp.readFile(path.join(dir, 'ok.bin')), fixture.okBody)

    const redirectResult = await waitDone(manager, redirect.id)
    assert.equal(redirectResult.snap.state, 'done')
    assert.deepEqual(await fsp.readFile(path.join(dir, 'redirect.bin')), fixture.okBody)

    const retryResult = await waitDone(manager, retry.id)
    assert.equal(retryResult.snap.state, 'done')
    const retryTypes = retryResult.newEvents.map((ev) => ev.type)
    assert.ok(retryTypes.includes('http_error'), `expected http_error, got ${retryTypes}`)
    assert.ok(retryTypes.includes('retry'), `expected retry, got ${retryTypes}`)
    assert.ok(retryTypes.includes('success'), `expected success, got ${retryTypes}`)
    assert.equal(retryResult.snap.attempt, 2)

    const stallResult = await waitDone(manager, stall.id)
    assert.equal(stallResult.snap.state, 'done')
    const stallTypes = stallResult.newEvents.map((ev) => ev.type)
    assert.ok(stallTypes.includes('stall'), `expected stall, got ${stallTypes}`)
    assert.ok(stallTypes.includes('resumed'), `expected resumed, got ${stallTypes}`)
    assert.ok(stallTypes.includes('success'), `expected success, got ${stallTypes}`)
    assert.deepEqual(await fsp.readFile(path.join(dir, 'stall.bin')), fixture.stallBody)

    const badResult = await waitDone(manager, badhash.id)
    assert.equal(badResult.snap.state, 'done')
    const badTypes = badResult.newEvents.map((ev) => ev.type)
    assert.ok(badTypes.includes('checksum_mismatch'), `expected checksum_mismatch, got ${badTypes}`)
    assert.ok(badTypes.includes('retry'), `expected retry, got ${badTypes}`)
    assert.ok(badTypes.includes('success'), `expected success, got ${badTypes}`)
    assert.equal(badResult.snap.sha256Ok, true)

    const missingResult = await waitDone(manager, missing.id)
    assert.equal(missingResult.snap.state, 'failed')
    const missingTypes = missingResult.newEvents.map((ev) => ev.type)
    assert.ok(missingTypes.includes('http_error'), `expected http_error, got ${missingTypes}`)
    assert.ok(missingTypes.includes('final_failure'), `expected final_failure, got ${missingTypes}`)
    assert.equal(missingResult.snap.maxAttempts, 1)

    const state = manager.publicState()
    assert.equal(state.summary.total, 6)
    assert.equal(state.summary.finished, 6)
    assert.equal(state.summary.succeeded, 5)
    assert.equal(state.summary.failed, 1)
    assert.equal(state.summary.running, 0)
    assert.equal(state.summary.currentJobId, null)
    assert.ok(state.summary.faultCount >= 4)
    assert.equal(state.summary.percent, 1)
    assert.ok(state.jobs.every((job) => Array.isArray(job.events)))
    assert.ok(state.events.some((ev) => ev.type === 'checksum_mismatch'))
    assert.equal(fixture.stats().retryCount, 2)
    assert.equal(fixture.stats().hashCount, 2)
  } finally {
    manager.dispose()
    await new Promise((resolve) => fixture.server.close(resolve))
    await fsp.rm(dir, { recursive: true, force: true })
  }
})

test('download manager: cancel, wait-any and new-event delivery', async () => {
  const fixture = makeFixtureServer()
  await new Promise((resolve) => fixture.server.listen(0, '127.0.0.1', resolve))
  const port = fixture.server.address().port
  const base = `http://127.0.0.1:${port}`
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'longstatus-plugin-test-'))
  const manager = new DownloadManager()
  try {
    const slow = manager.startDownload({ url: `${base}/slow`, destination: path.join(dir, 'slow.bin') })
    await sleep(80)
    manager.cancelDownload(slow.id)
    const { snap } = await waitDone(manager, slow.id)
    assert.equal(snap.state, 'canceled')
    assert.equal(snap.status.code, 'canceled')
    await assert.rejects(() => fsp.stat(path.join(dir, 'slow.bin')))

    const retry = manager.startDownload({ url: `${base}/retry`, destination: path.join(dir, 'retry.bin'), retryBackoffMs: 10 })
    const any = await manager.waitAny(3)
    assert.equal(any.jobs.length >= 1, true)
    const events = any.jobs.flatMap((job) => job.newEvents || [])
    assert.ok(events.length >= 1)
    assert.ok(events.some((ev) => ev.type === 'http_error'))
    assert.equal(any.needsUserUpdate, true)

    // Deliveries are incremental: waiting again should not repeat already delivered events.
    const second = await manager.waitAny(3)
    const secondEvents = second.jobs.flatMap((job) => job.newEvents || [])
    assert.equal(secondEvents.some((ev) => ev.type === 'http_error'), false)
    const done = await waitDone(manager, retry.id)
    assert.equal(done.snap.state, 'done')
    assert.equal(fixture.stats().slowOpen, 1)
  } finally {
    manager.dispose()
    await new Promise((resolve) => fixture.server.close(resolve))
    await fsp.rm(dir, { recursive: true, force: true })
  }
})
