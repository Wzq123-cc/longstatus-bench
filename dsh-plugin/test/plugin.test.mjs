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
  const guards = []
  const listeners = {}
  const rootAgents = []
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
      guard(guard) {
        guards.push(guard)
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
      if (!listeners[event]) listeners[event] = []
      listeners[event].push(cb)
      return () => {}
    },
    effect(factory) {
      cleanup = factory()
    },
    get(service) {
      if (service === 'sessions') return { list: () => [] }
      if (service === 'agents') return { roots: () => rootAgents }
      return undefined
    },
  }
  return { ctx, routes, tools, prompts, taps, injects, guards, listeners, rootAgents, cleanup: () => cleanup?.() }
}

function callJsonRoute(route, method, payload) {
  return new Promise((resolve) => {
    let onData = null
    let onEnd = null
    let code = 0
    let headers = {}
    const req = {
      method,
      on(event, cb) {
        if (event === 'data') onData = cb
        if (event === 'end') onEnd = cb
      },
    }
    const res = {
      writeHead(c, h) {
        code = c
        headers = h || {}
      },
      end(body) {
        resolve({ code, headers, body: Buffer.isBuffer(body) ? body.toString('utf8') : String(body ?? '') })
      },
    }
    route.handler(req, res)
    if (payload !== undefined && onData) onData(Buffer.from(JSON.stringify(payload)))
    onEnd?.()
  })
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
  const previousSettingsPath = process.env.DSH_LONGSTATUS_SETTINGS_PATH
  process.env.DSH_LONGSTATUS_SETTINGS_PATH = path.join(dir, 'settings.json')
  const mock = makeCtx()
  try {
    apply(mock.ctx)
    assert.equal(name, 'longstatus-monitor')
    assert.deepEqual(inject, ['webServer', 'tools', 'systemPrompt', 'sessions'])
    assert.equal(mock.tools.length, 6)
    assert.equal(mock.routes.length, 3)
    assert.ok(mock.listeners['agent/assistant-stream'] && mock.listeners['agent/assistant-stream'].length === 1)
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
    assert.match(mock.prompts[0].text(), /自然拆分/)
    assert.match(mock.prompts[0].text(), /长任务进展播报/)
    assert.match(mock.prompts[0].text(), /拆分/)
    assert.ok(mock.prompts[0].text().includes('主动'))

    const widgetRoute = mock.routes.find((route) => route.path === '/dsh-longstatus/widget.js')
    const widget = await callRoute(widgetRoute)
    assert.equal(widget.code, 200)
    assert.ok(widget.body.includes('__dshLongStatusWidget'))
    assert.ok(widget.body.includes('全部任务'))
    assert.ok(widget.body.includes('/dsh-longstatus/state'))
    assert.ok(widget.body.includes('粗估剩余'))
    assert.ok(widget.body.includes('建议在自然检查点用 todo_write'))
    assert.ok(widget.body.includes('等待输出'))
    assert.ok(widget.body.includes('阶段粗估还需'))
    assert.ok(widget.body.includes('次粗估'))
    assert.ok(widget.body.includes('etaEstimateCount'))
    assert.ok(widget.body.includes('已重估剩余'))
    assert.ok(widget.body.includes('dsh-longstatus-pill-pos-v1'))
    assert.ok(widget.body.includes('function positionCard'))
    assert.ok(widget.body.includes('cardAnchor = pill.getBoundingClientRect()'))
    assert.ok(widget.body.includes('card.style.maxHeight'))
    assert.ok(widget.body.includes('-webkit-app-region: no-drag'))
    assert.ok(widget.body.includes('suppressPillClickUntil'))
    assert.ok(widget.body.includes('function openCard'))
    assert.ok(widget.body.includes('TOP_SAFE = 56'))
    assert.ok(widget.body.includes('CARD_POS_KEY'))
    assert.ok(widget.body.includes('function clampCardPos'))
    assert.ok(widget.body.includes('head.addEventListener("pointerdown"'))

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

    assert.equal(mock.guards.length, 1)
    const settingsRoute = mock.routes.find((route) => route.path === '/dsh-longstatus/settings')
    assert.ok(settingsRoute)
    const initialSettings = JSON.parse((await callJsonRoute(settingsRoute, 'GET')).body)
    assert.equal(initialSettings.requireTodoBeforeTools, false)
    const defaultState = JSON.parse((await callRoute(stateRoute)).body)
    assert.equal(defaultState.settings.requireTodoBeforeTools, false)

    const guard = mock.guards[0]
    const agent = { id: 'guard-agent', session: { id: 'guard-agent' } }
    mock.rootAgents.push(agent)
    const guardSession = { id: 'guard-agent', header: { cwd: 'C:/work/guard' } }
    for (const cb of mock.listeners['session/event'] || []) {
      cb(guardSession, { type: 'turn/start', time: Date.now(), data: { turn: 1 } })
    }
    assert.equal(guard({ name: 'ops_bash', agent }), undefined)
    const on = await callJsonRoute(settingsRoute, 'POST', { requireTodoBeforeTools: true })
    assert.equal(on.code, 200)
    assert.match(guard({ name: 'ops_bash', agent }), /todo_write/)
    assert.equal(guard({ name: 'todo_write', agent }), undefined)
    assert.match(mock.prompts[0].text(), /已开启/)
    for (const cb of mock.listeners['session/event'] || []) {
      cb(guardSession, {
        type: 'todo/write',
        time: Date.now(),
        data: { todos: [{ content: '验证强制计划', status: 'in_progress' }] },
      })
    }
    assert.equal(guard({ name: 'ops_bash', agent }), undefined)
    // Long-task splitting and narration are advisory only: they must never add
    // an extra tool round-trip by rejecting the next tool call.
    for (const cb of mock.listeners['session/event'] || []) {
      cb(guardSession, {
        type: 'todo/write',
        time: Date.now() - 100000,
        data: { todos: [{ content: '一个很长的子任务', status: 'in_progress' }] },
      })
    }
    assert.equal(guard({ name: 'ops_bash', agent }), undefined)
    const now = Date.now()
    for (const cb of mock.listeners['session/event'] || []) {
      cb(guardSession, {
        type: 'tool/call',
        time: now,
        data: { turn: 1, step: 1, callId: 'guard-fail', name: 'read', arguments: '{"file_path":"missing"}' },
      })
      cb(guardSession, {
        type: 'tool/result',
        time: now + 10,
        data: {
          message: {
            toolCallId: 'guard-fail',
            isError: true,
            content: [{ type: 'text', text: 'missing file' }],
          },
        },
      })
    }
    assert.equal(guard({ name: 'ops_bash', agent }), undefined)
    const off = await callJsonRoute(settingsRoute, 'POST', { requireTodoBeforeTools: false })
    assert.equal(off.code, 200)
    assert.match(mock.prompts[0].text(), /已关闭/)
  } finally {
    if (previousSettingsPath === undefined) delete process.env.DSH_LONGSTATUS_SETTINGS_PATH
    else process.env.DSH_LONGSTATUS_SETTINGS_PATH = previousSettingsPath
    mock.cleanup()
    await new Promise((resolve) => fixture.close(resolve))
    await fsp.rm(dir, { recursive: true, force: true })
  }
})
