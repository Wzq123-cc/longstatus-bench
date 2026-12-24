import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { promises as fsp } from 'node:fs'

import { apply, name, inject } from '../lib/index.js'

function makeCtx() {
  const routes = []
  const tools = []
  const prompts = []
  const taps = []
  const injects = []
  let cleanup = null
  const ctx = {
    webServer: {
      register(options) {
        routes.push(options)
        return () => {}
      },
      tapIndex(fn) {
        taps.push(fn)
        return () => {}
      },
    },
    tools: {
      register(tool) {
        tools.push(tool)
        return () => {}
      },
    },
    systemPrompt: {
      section(section) {
        prompts.push(section)
        return () => {}
      },
    },
    on(event, cb) {
      if (event === 'webserver/index-inject') injects.push(cb)
      return () => {}
    },
    effect(factory) {
      cleanup = factory()
    },
    get(service) {
      if (service === 'sessions') return { list: () => [] }
      return undefined
    },
  }
  return { ctx, routes, tools, prompts, taps, injects, cleanup: () => cleanup?.() }
}

function callRoute(route, url = '/') {
  return new Promise((resolve) => {
    let code = 0
    let headers = {}
    route.handler(
      { url },
      {
        writeHead(c, h) {
          code = c
          headers = h || {}
        },
        end(body) {
          resolve({ code, headers, body: Buffer.isBuffer(body) ? body.toString('utf8') : String(body ?? '') })
        },
      },
    )
  })
}

test('plugin registers tools, routes, system prompt and widget injection', async () => {
  const fixture = http.createServer((req, res) => {
    const body = Buffer.from('hello from longstatus plugin test')
    res.writeHead(200, { 'Content-Length': String(body.length) })
    res.end(body)
  })
  await new Promise((resolve) => fixture.listen(0, '127.0.0.1', resolve))
  const port = fixture.address().port
  const base = `http://127.0.0.1:${port}`
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'longstatus-plugin-smoke-'))
  const mock = makeCtx()
  try {
    apply(mock.ctx)
    assert.equal(name, 'longstatus-monitor')
    assert.deepEqual(inject, ['webServer', 'tools', 'systemPrompt', 'sessions'])
    assert.equal(mock.tools.length, 6)
    assert.equal(mock.routes.length, 2)
    assert.equal(mock.tools.length, 6)
    const names = mock.tools.map((tool) => tool.name).sort()
    assert.deepEqual(names, [
      'longstatus_cancel_download',
      'longstatus_check_all',
      'longstatus_check_download',
      'longstatus_start_download',
      'longstatus_wait_any',
      'longstatus_wait_download',
    ])
    const startSchema = mock.tools.find((tool) => tool.name === 'longstatus_start_download').parameters.properties
    assert.ok(startSchema.headers)
    assert.ok(startSchema.cookies)
    assert.ok(startSchema.proxy)
    assert.ok(startSchema.resume)
    assert.equal(mock.prompts.length, 1)
    assert.match(mock.prompts[0].text(), /longstatus_start_download/)
    assert.match(mock.prompts[0].text(), /todo_write/)
    assert.match(mock.prompts[0].text(), /非下载/)
    assert.match(mock.prompts[0].text(), /强制计划规则/)
    assert.ok(mock.prompts[0].text().includes('主动'))

    const widgetRoute = mock.routes.find((route) => route.path === '/dsh-longstatus/widget.js')
    const widget = await callRoute(widgetRoute)
    assert.equal(widget.code, 200)
    assert.ok(widget.body.includes('__dshLongStatusWidget'))
    assert.ok(widget.body.includes('全部任务'))
    assert.ok(widget.body.includes('/dsh-longstatus/state'))

    const stateRoute = mock.routes.find((route) => route.path === '/dsh-longstatus/state')
    const emptyState = JSON.parse((await callRoute(stateRoute)).body)
    assert.equal(emptyState.downloads.summary.total, 0)
    assert.equal(emptyState.currentSession, null)
    assert.equal(emptyState.sessions.length, 0)
    assert.ok(Array.isArray(emptyState.events))

    const tap = mock.taps[0]('<html><body></body></html>')
    assert.ok(tap.includes('/dsh-longstatus/widget.js'))
    const table = []
    mock.injects[0](table)
    assert.equal(table.length, 1)
    assert.ok(table[0].text.includes('/dsh-longstatus/widget.js'))

    const startTool = mock.tools.find((tool) => tool.name === 'longstatus_start_download')
    const waitTool = mock.tools.find((tool) => tool.name === 'longstatus_wait_download')
    const checkAllTool = mock.tools.find((tool) => tool.name === 'longstatus_check_all')
    const start = await startTool.execute({ url: `${base}/file.bin`, destination: path.join(dir, 'file.bin') })
    assert.match(start.text, /已启动下载任务/)
    assert.ok(start.data.job.id)

    let last = start
    let waited = null
    for (let i = 0; i < 30; i += 1) {
      waited = await waitTool.execute({ job_id: start.data.job.id, seconds: 1 })
      last = waited
      if (waited.data.job.state === 'done' || waited.data.job.state === 'failed') break
    }
    assert.equal(last.data.job.state, 'done')
    assert.ok(waited.text.includes('下载完成'))
    const checkAll = await checkAllTool.execute({})
    assert.ok(checkAll.text.includes('已完成 1/1'))
    assert.ok(checkAll.data.jobs[0].sha256)
    const finalState = JSON.parse((await callRoute(stateRoute)).body)
    assert.equal(finalState.downloads.summary.total, 1)
    assert.equal(finalState.downloads.summary.finished, 1)
    assert.equal(finalState.downloads.summary.succeeded, 1)
    assert.equal(finalState.sessions.length, 0)

    const cancelTool = mock.tools.find((tool) => tool.name === 'longstatus_cancel_download')
    const cancelResult = await cancelTool.execute({ job_id: 'missing-job' })
    assert.match(cancelResult.text, /失败/)
  } finally {
    mock.cleanup()
    await new Promise((resolve) => fixture.close(resolve))
    await fsp.rm(dir, { recursive: true, force: true })
  }
})
