import test from 'node:test'
import assert from 'node:assert/strict'

import { SessionMonitor, describeToolCall } from '../lib/monitor.js'

function makeSession(id, cwd) {
  return { id, header: { cwd } }
}

function event(type, time, data = {}) {
  return { type, time, data }
}

test('describeToolCall produces readable actions for common DSH tools', () => {
  assert.equal(describeToolCall('ops_bash', '{"command":"npm test"}'), '终端：npm test')
  assert.equal(describeToolCall('read', '{"file_path":"C:/work/README.md"}'), '读取 README.md')
  assert.equal(describeToolCall('write', '{"file_path":"C:/work/a.txt"}'), '写入 a.txt')
  assert.equal(describeToolCall('edit', '{"file_path":"C:/work/a.txt"}'), '编辑 a.txt')
  assert.equal(describeToolCall('grep', '{"pattern":"TODO"}'), '搜索 TODO')
  assert.equal(describeToolCall('todo_write', '{"todos":[]}'), '更新任务计划')
  assert.equal(describeToolCall('longstatus_start_download', '{"url":"http://x/a.bin"}'), '下载 a.bin')
  assert.match(describeToolCall('subagent', '{"description":"调研 API"}'), /^子任务：调研 API/)
  assert.match(describeToolCall('some_custom_tool', '{"path":"C:/x/y"}'), /some_custom_tool/)
  assert.equal(describeToolCall('unknown_tool', '{"command":"echo hi"}'), 'unknown_tool：echo hi')
  assert.equal(describeToolCall('ops_bash', 'not json'), 'ops_bash')
})

test('session monitor tracks turn, tools, todos, errors and ETA automatically', () => {
  let now = 1000
  const monitor = new SessionMonitor({ now: () => now })
  const session = makeSession('s1', 'C:/work/project-a')

  monitor.onSessionEvent(session, event('session/title', 1000, { title: '项目 A 任务' }))
  monitor.onSessionEvent(session, event('turn/start', 2000, { turn: 1 }))
  let state = monitor.publicState()
  assert.equal(state.activeSessionCount, 1)
  assert.equal(state.currentSession.id, 's1')
  assert.equal(state.currentSession.status, 'running')
  assert.equal(state.currentSession.project, 'project-a')

  monitor.onSessionEvent(session, event('tool/call', 3000, {
    turn: 1, step: 1, callId: 'c1', name: 'ops_bash', arguments: '{"command":"npm test"}',
  }))
  now = 4000
  state = monitor.publicState()
  assert.equal(state.currentSession.currentTool.name, 'ops_bash')
  assert.equal(state.currentSession.currentTool.action, '终端：npm test')
  assert.equal(state.currentSession.currentTool.elapsedMs, 1000)
  assert.equal(state.currentSession.turnTools.running, 1)

  monitor.onSessionEvent(session, event('tool/result', 5000, {
    turn: 1, step: 1, message: { toolCallId: 'c1', content: [{ type: 'text', text: 'ok' }] },
  }))
  monitor.onSessionEvent(session, event('tool/call', 5100, {
    turn: 1, step: 2, callId: 'c2', name: 'read', arguments: '{"file_path":"C:/work/project-a/README.md"}',
  }))
  monitor.onSessionEvent(session, event('tool/result', 5200, {
    turn: 1, step: 2,
    message: { toolCallId: 'c2', isError: true, content: [{ type: 'text', text: 'file not found' }] },
    error: { name: 'ReadError' },
  }))
  now = 6000
  state = monitor.publicState()
  assert.equal(state.currentSession.turnTools.total, 2)
  assert.equal(state.currentSession.turnTools.done, 1)
  assert.equal(state.currentSession.turnTools.failed, 1)
  assert.equal(state.currentSession.turnTools.running, 0)
  assert.equal(state.currentSession.currentAction, '模型处理中…')

  monitor.onSessionEvent(session, event('todo/write', 6000, {
    todos: [
      { content: '实现下载器', status: 'in_progress' },
      { content: '写测试', status: 'pending' },
      { content: '更新文档', status: 'pending' },
    ],
  }))
  now = 8000
  state = monitor.publicState()
  assert.equal(state.currentSession.todo.total, 3)
  assert.equal(state.currentSession.todo.completed, 0)
  assert.equal(state.currentSession.todo.current.content, '实现下载器')
  assert.equal(state.currentSession.todo.current.elapsedMs, 2000)
  // No completed todo yet: fall back to completed tool durations (median ~1s)
  // and mark the result as a coarse estimate instead of hiding it.
  assert.equal(state.currentSession.todo.etaSeconds, 3)
  assert.equal(state.currentSession.todo.etaBasis, 'tool-history')
  assert.equal(state.currentSession.todo.etaIsCoarse, true)
  assert.equal(state.currentSession.todo.etaReestimated, true)

  monitor.onSessionEvent(session, event('todo/write', 9000, {
    todos: [
      { content: '实现下载器', status: 'completed' },
      { content: '写测试', status: 'in_progress' },
      { content: '更新文档', status: 'pending' },
    ],
  }))
  now = 11000
  state = monitor.publicState()
  assert.equal(state.currentSession.todo.completed, 1)
  assert.equal(state.currentSession.todo.inProgress, 1)
  assert.equal(state.currentSession.todo.pending, 1)
  assert.equal(state.currentSession.todo.percent, 1 / 3)
  assert.equal(state.currentSession.todo.current.content, '写测试')
  // avg completed task = 3s; current task has been running 2s; pending contributes 3s.
  assert.equal(state.currentSession.todo.etaSeconds, 4)

  monitor.onSessionEvent(session, event('todo/write', 12000, {
    todos: [
      { content: '实现下载器', status: 'completed' },
      { content: '写测试', status: 'completed' },
      { content: '更新文档', status: 'completed' },
    ],
  }))
  now = 13000
  state = monitor.publicState()
  assert.equal(state.currentSession.todo.percent, 1)
  assert.equal(state.currentSession.todo.etaSeconds, 0)

  monitor.onSessionEvent(session, event('turn/end', 14000, { turn: 1, reason: { kind: 'completed' } }))
  now = 15000
  state = monitor.publicState()
  assert.equal(state.currentSession.status, 'idle')
  assert.equal(state.currentSession.todo.completed, 3)
  const types = state.events.map((ev) => ev.type)
  for (const type of ['turn/start', 'tool/call', 'tool/error', 'todo', 'turn/end']) {
    assert.ok(types.includes(type), `missing event type ${type}`)
  }
  const errorEvent = state.events.find((ev) => ev.type === 'tool/error')
  assert.match(errorEvent.text, /file not found/)
})

test('todo ETA falls back to tool history and ignores a long first task once quick tasks complete', () => {
  let now = 1000
  const monitor = new SessionMonitor({ now: () => now })
  const session = makeSession('s-eta', 'C:/work/eta')

  monitor.onSessionEvent(session, event('turn/start', 1000, { turn: 1 }))
  monitor.onSessionEvent(session, event('todo/write', 2000, {
    todos: [
      { content: '准备工作', status: 'in_progress' },
      { content: '检查接口', status: 'pending' },
      { content: '更新文档', status: 'pending' },
    ],
  }))

  now = 3000
  let state = monitor.publicState()
  // No duration exists yet: 30s per item is shown as a clearly-marked coarse estimate.
  assert.equal(state.currentSession.todo.etaBasis, 'default')
  assert.equal(state.currentSession.todo.etaIsCoarse, true)
  assert.equal(state.currentSession.todo.etaSeconds, 89)
  assert.equal(state.currentSession.todo.typicalSeconds, 30)
  assert.equal(state.currentSession.todo.items[0].estimateSeconds, 30)
  assert.equal(state.currentSession.todo.items[1].estimateSeconds, 30)

  // First task takes 100s.
  now = 102000
  monitor.onSessionEvent(session, event('todo/write', 102000, {
    todos: [
      { content: '准备工作', status: 'completed' },
      { content: '检查接口', status: 'in_progress' },
      { content: '更新文档', status: 'pending' },
    ],
  }))
  state = monitor.publicState()
  assert.equal(state.currentSession.todo.etaBasis, 'todo-history')
  assert.equal(state.currentSession.todo.etaIsCoarse, true)
  assert.equal(state.currentSession.todo.etaSeconds, 200)
  assert.equal(state.currentSession.todo.items[0].durationMs, 100000)

  // The second task is quick (2s); the 100s first task should no longer dominate.
  now = 104000
  monitor.onSessionEvent(session, event('todo/write', 104000, {
    todos: [
      { content: '准备工作', status: 'completed' },
      { content: '检查接口', status: 'completed' },
      { content: '更新文档', status: 'in_progress' },
    ],
  }))
  state = monitor.publicState()
  assert.equal(state.currentSession.todo.etaBasis, 'todo-history')
  assert.equal(state.currentSession.todo.etaSeconds, 2)
  assert.equal(state.currentSession.todo.typicalSeconds, 2)
  assert.equal(state.currentSession.todo.etaIsCoarse, true)
  assert.equal(state.currentSession.todo.items[1].durationMs, 2000)
  assert.equal(state.currentSession.todo.items[2].estimateSeconds, 2)
})

test('overrun estimates are recalculated at each expiry and count down between them', () => {
  let now = 1000
  const monitor = new SessionMonitor({ now: () => now })
  const session = makeSession('s-reestimate', 'C:/work/reestimate')

  monitor.onSessionEvent(session, event('turn/start', 1000, { turn: 1 }))
  monitor.onSessionEvent(session, event('todo/write', 2000, {
    todos: [
      { content: '长任务', status: 'in_progress' },
      { content: '待办', status: 'pending' },
    ],
  }))
  monitor.onSessionEvent(session, event('step/start', 2000, { turn: 1, step: 1 }))

  now = 42000
  const state = monitor.publicState()
  // Default todo baseline is 30s; active has run 40s: expected total max(60s, 60s),
  // active remainder 20s + pending 30s = 50s.
  assert.equal(state.currentSession.todo.etaReestimated, true)
  assert.equal(state.currentSession.todo.etaSeconds, 50)
  assert.equal(state.currentSession.todo.items[0].estimateSeconds, 60)
  assert.equal(state.currentSession.todo.items[0].reestimated, true)
  assert.equal(state.currentSession.todo.items[0].estimateCount, 2)
  assert.equal(state.currentSession.todo.etaEstimateCount, 2)
  // Model baseline is 20s; 40s elapsed -> refreshed estimate 60s, 20s remaining.
  assert.equal(state.currentSession.stage.type, 'model')
  assert.equal(state.currentSession.stage.reestimated, true)
  assert.equal(state.currentSession.stage.estimatedTotalMs, 60000)
  assert.equal(state.currentSession.stage.etaSeconds, 20)
  assert.equal(state.currentSession.stage.estimateCount, 2)

  // Between expiries the estimate stays fixed and the remaining time counts down.
  now = 50000
  const midway = monitor.publicState()
  assert.equal(midway.currentSession.stage.estimatedTotalMs, 60000)
  assert.equal(midway.currentSession.stage.etaSeconds, 12)
  assert.equal(midway.currentSession.stage.estimateCount, 2)
  assert.equal(midway.currentSession.todo.items[0].estimatedTotalMs, 60000)
  assert.equal(midway.currentSession.todo.etaSeconds, 42)
  assert.equal(midway.currentSession.todo.etaEstimateCount, 2)

  // Reaching that estimate triggers another re-estimate (60s -> 90s, third estimate).
  now = 62000
  const again = monitor.publicState()
  assert.equal(again.currentSession.stage.estimatedTotalMs, 90000)
  assert.equal(again.currentSession.stage.etaSeconds, 30)
  assert.equal(again.currentSession.stage.estimateCount, 3)
  assert.equal(again.currentSession.todo.items[0].estimatedTotalMs, 90000)
  assert.equal(again.currentSession.todo.items[0].estimateCount, 3)
  assert.equal(again.currentSession.todo.etaSeconds, 60)
  assert.equal(again.currentSession.todo.etaEstimateCount, 3)
})

test('long todo detection uses elapsed time and tool count, and clears after re-splitting', () => {
  let now = 1000
  const monitor = new SessionMonitor({
    now: () => now,
    todoSplitThresholdMs: 5000,
    todoSplitToolThreshold: 2,
  })
  const session = makeSession('s-split', 'C:/work/split')

  monitor.onSessionEvent(session, event('turn/start', 1000, { turn: 1 }))
  monitor.onSessionEvent(session, event('todo/write', 1000, {
    todos: [
      { content: '实现大任务', status: 'in_progress' },
      { content: '收尾', status: 'pending' },
    ],
  }))
  now = 2000
  assert.equal(monitor.todoSplitAdvice('s-split'), null)

  monitor.onSessionEvent(session, event('tool/call', 2000, {
    turn: 1, step: 1, callId: 'k1', name: 'read', arguments: '{"file_path":"C:/work/split/a.js"}',
  }))
  monitor.onSessionEvent(session, event('tool/call', 2100, {
    turn: 1, step: 2, callId: 'k2', name: 'edit', arguments: '{"file_path":"C:/work/split/a.js"}',
  }))
  now = 2200
  let state = monitor.publicState()
  assert.equal(state.currentSession.todo.current.toolCount, 2)
  assert.equal(state.currentSession.todo.longRunning, true)
  const byTools = monitor.todoSplitAdvice('s-split')
  assert.equal(byTools.reason, 'tools')
  assert.equal(byTools.toolCount, 2)

  // Re-splitting replaces the single long item with smaller items; the hint clears.
  monitor.onSessionEvent(session, event('todo/write', 2200, {
    todos: [
      { content: '实现大任务：读取代码', status: 'in_progress' },
      { content: '实现大任务：修改代码', status: 'pending' },
      { content: '实现大任务：测试', status: 'pending' },
    ],
  }))
  now = 2300
  assert.equal(monitor.todoSplitAdvice('s-split'), null)
  state = monitor.publicState()
  assert.equal(state.currentSession.todo.total, 3)
  assert.equal(state.currentSession.todo.current.content, '实现大任务：读取代码')
  assert.equal(state.currentSession.todo.current.toolCount, 0)
  assert.equal(state.currentSession.todo.longRunning, false)

  // Elapsed time alone can trigger the same split advice.
  now = 8000
  assert.equal(monitor.todoSplitAdvice('s-split').reason, 'time')
})

test('model stream tracks stage elapsed, chunks, chars and switches to the tool stage', () => {
  let now = 1000
  const monitor = new SessionMonitor({ now: () => now })
  const session = makeSession('s-model', 'C:/work/model')

  monitor.onSessionEvent(session, event('turn/start', 1000, { turn: 1 }))
  monitor.onSessionEvent(session, event('step/start', 1100, { turn: 1, step: 1 }))
  now = 2000
  let state = monitor.publicState()
  assert.equal(state.currentSession.stage.type, 'model')
  assert.equal(state.currentSession.stage.label, '模型处理中')
  assert.equal(state.currentSession.stage.elapsedMs, 900)
  assert.equal(state.currentSession.stage.typicalMs, 20000)
  assert.equal(state.currentSession.stage.coarse, true)
  assert.equal(state.currentSession.stage.chunkCount, 0)
  assert.equal(state.currentSession.stage.etaSeconds, 19)

  monitor.onAssistantStream({ agent: { session }, frame: { type: 'start', attemptId: 's-model:1', turn: 1, step: 1 } })
  now = 2500
  monitor.onAssistantStream({
    agent: { session },
    frame: { type: 'chunk', attemptId: 's-model:1', time: 2500, chunk: { type: 'text-delta', text: 'hello' } },
  })
  now = 3000
  state = monitor.publicState()
  assert.equal(state.currentSession.stage.label, '模型输出中')
  assert.equal(state.currentSession.stage.elapsedMs, 1900)
  assert.equal(state.currentSession.stage.chunkCount, 1)
  assert.equal(state.currentSession.stage.chars, 5)
  assert.equal(state.currentSession.model.active, true)

  now = 4000
  monitor.onAssistantStream({ agent: { session }, frame: { type: 'end', attemptId: 's-model:1' } })
  state = monitor.publicState()
  assert.equal(state.currentSession.stage.label, '模型输出完成')
  assert.equal(state.currentSession.model.active, false)
  assert.equal(state.currentSession.model.typicalMs, 2900)
  assert.equal(state.currentSession.model.coarse, true)

  monitor.onSessionEvent(session, event('assistant/message', 4100, { turn: 1, step: 1 }))
  monitor.onSessionEvent(session, event('tool/call', 4200, {
    turn: 1, step: 1, callId: 't1', name: 'read', arguments: '{"file_path":"C:/work/model/a.js"}',
  }))
  now = 5200
  state = monitor.publicState()
  assert.equal(state.currentSession.stage.type, 'tool')
  assert.equal(state.currentSession.stage.elapsedMs, 1000)
  assert.equal(state.currentSession.stage.typicalMs, 30000)
  assert.equal(state.currentSession.stage.coarse, true)
})

test('narration is required after a failed or long step and clears on visible assistant text', () => {
  let now = 1000
  const monitor = new SessionMonitor({ now: () => now, narrationThresholdMs: 5000 })
  const session = makeSession('s-narr', 'C:/work/narr')

  monitor.onSessionEvent(session, event('turn/start', 1000, { turn: 1 }))
  monitor.onSessionEvent(session, event('tool/call', 2000, {
    turn: 1, step: 1, callId: 'f1', name: 'read', arguments: '{"file_path":"C:/work/narr/missing.txt"}',
  }))
  now = 3000
  monitor.onSessionEvent(session, event('tool/result', 3000, {
    turn: 1,
    step: 1,
    message: {
      toolCallId: 'f1',
      isError: true,
      content: [{ type: 'text', text: 'file not found' }],
    },
    error: { name: 'ReadError' },
  }))
  let state = monitor.publicState()
  assert.equal(state.currentSession.narration.required, true)
  assert.match(state.currentSession.brief.problem.text, /file not found/)
  assert.match(state.currentSession.brief.next, /下一步：/)
  assert.ok(monitor.narrationAdvice('s-narr'))
  assert.ok(monitor.requestNarration('s-narr'))
  // One nudge per requirement, so a silent model cannot deadlock forever.
  assert.equal(monitor.narrationAdvice('s-narr'), null)

  monitor.onSessionEvent(session, event('assistant/message', 4000, {
    turn: 1,
    step: 2,
    message: { content: [{ type: 'text', text: '读取失败，文件不存在；我将改用 glob 搜索正确路径，然后继续。' }] },
  }))
  state = monitor.publicState()
  assert.equal(state.currentSession.narration.required, false)
  assert.equal(state.currentSession.narration.lastAssistantTextAt, 4000)

  // A long successful tool also requires a user-visible post-result update.
  monitor.onSessionEvent(session, event('turn/start', 4500, { turn: 2 }))
  monitor.onSessionEvent(session, event('tool/call', 5000, {
    turn: 2, step: 1, callId: 'l1', name: 'ops_bash', arguments: '{"command":"sleep 5"}',
  }))
  now = 11000
  monitor.onSessionEvent(session, event('tool/result', 11000, {
    turn: 2,
    step: 1,
    message: { toolCallId: 'l1', content: [{ type: 'text', text: 'ok' }] },
  }))
  state = monitor.publicState()
  assert.equal(state.currentSession.narration.required, true)
  assert.equal(state.currentSession.brief, null)
})

test('session monitor detects generic tool failures, retries, stalls and recovery', () => {
  let now = 1000
  const monitor = new SessionMonitor({ now: () => now, toolStallThresholdMs: 1000 })
  const session = makeSession('s-errors', 'C:/work/generic')
  try {
    monitor.onSessionEvent(session, event('session/title', 1000, { title: '通用工具任务' }))
    monitor.onSessionEvent(session, event('turn/start', 1000, { turn: 1 }))
    monitor.onSessionEvent(session, event('tool/call', 1000, {
      turn: 1, step: 1, callId: 'g1', name: 'read', arguments: '{"file_path":"C:/work/generic/missing.txt"}',
    }))
    now = 2500
    monitor.tick()
    let state = monitor.publicState()
    assert.equal(state.currentSession.currentTool.name, 'read')
    assert.ok(state.events.some((ev) => ev.type === 'tool/stall'))
    assert.ok(state.alerts.some((alert) => alert.type === 'stall' && alert.tone === 'warn'))

    monitor.onSessionEvent(session, event('tool/result', 2600, {
      turn: 1, step: 1,
      message: { toolCallId: 'g1', isError: true, content: [{ type: 'text', text: 'file not found' }] },
      error: { name: 'ReadError' },
    }))
    monitor.onSessionEvent(session, event('tool/call', 2700, {
      turn: 1, step: 2, callId: 'g2', name: 'read', arguments: '{"file_path":"C:/work/generic/missing.txt"}',
    }))
    state = monitor.publicState()
    assert.ok(state.alerts.some((alert) => alert.type === 'failure' && alert.tone === 'error'))
    assert.ok(state.alerts.some((alert) => alert.type === 'retry' && /第 2 次/.test(alert.text)))
    assert.ok(state.alerts.every((alert) => alert.sessionTitle === '通用工具任务'))

    now = 4000
    state = monitor.publicState()
    assert.ok(state.events.some((ev) => ev.type === 'tool/stall'))
    monitor.onSessionEvent(session, event('tool/result', 4100, {
      turn: 1, step: 2,
      message: { toolCallId: 'g2', content: [{ type: 'text', text: 'ok' }] },
    }))
    state = monitor.publicState()
    assert.ok(state.alerts.some((alert) => alert.type === 'recovered' && alert.tone === 'ok'))
    assert.equal(state.currentSession.lastAlert.type, 'recovered')
    const types = state.alerts.map((alert) => alert.type)
    for (const type of ['stall', 'failure', 'retry', 'recovered']) {
      assert.ok(types.includes(type), `missing alert type ${type}`)
    }
    const eventTypes = state.events.map((ev) => ev.type)
    for (const type of ['tool/stall', 'tool/error', 'tool/retry', 'tool/recovered']) {
      assert.ok(eventTypes.includes(type), `missing event type ${type}`)
    }
  } finally {
    // no timer was started (attach not called)
  }
})

test('session monitor does not invent x/y numbers without a todo plan', () => {
  let now = 1000
  const monitor = new SessionMonitor({ now: () => now })
  const session = makeSession('s-no-todo', 'C:/work/no-todo')
  monitor.onSessionEvent(session, event('turn/start', 1000, { turn: 1 }))
  monitor.onSessionEvent(session, event('tool/call', 2000, {
    turn: 1, step: 1, callId: 'a1', name: 'ops_bash', arguments: '{"command":"npm test"}',
  }))
  monitor.onSessionEvent(session, event('tool/result', 3000, {
    turn: 1, step: 1, message: { toolCallId: 'a1', content: [{ type: 'text', text: 'ok' }] },
  }))
  const state = monitor.publicState()
  assert.equal(state.currentSession.todo.total, 0)
  assert.equal(state.currentSession.todo.percent, null)
  assert.equal(state.currentSession.fallbackPlan, undefined)
  assert.equal(state.currentSession.currentTool, null)
  assert.equal(state.currentSession.currentAction, '模型处理中…')
})

test('session monitor seeds live sessions from projections and tracks multiple projects', () => {
  const sessionA = makeSession('a', 'C:/work/alpha')
  const sessionB = makeSession('b', 'C:/work/beta')
  const listeners = []
  const ctx = {
    on(channel, handler) {
      if (channel === 'session/event') listeners.push(handler)
      return () => {}
    },
    get(service) {
      if (service === 'sessions') return { list: () => [sessionA] }
      if (service === 'sessionProjections') {
        return {
          stateOf(session, key) {
            if (session.id !== 'a') return null
            if (key === 'title') return '已有项目会话'
            if (key === 'todos') return [
              { content: '旧计划一', status: 'completed' },
              { content: '旧计划二', status: 'pending' },
            ]
            return null
          },
        }
      }
      return undefined
    },
  }
  const monitor = new SessionMonitor()
  const dispose = monitor.attach(ctx)
  let state = monitor.publicState()
  assert.equal(state.sessions.length, 1)
  assert.equal(state.sessions[0].id, 'a')
  assert.equal(state.sessions[0].project, 'alpha')
  assert.equal(state.sessions[0].todo.total, 2)
  assert.equal(state.sessions[0].todo.completed, 1)
  assert.equal(state.currentSession, null) // no live event yet

  // A second project starts running; it becomes the current widget session.
  monitor.onSessionEvent(sessionB, event('turn/start', 1000, { turn: 1 }))
  monitor.onSessionEvent(sessionB, event('session/title', 1100, { title: 'Beta 项目' }))
  monitor.onSessionEvent(sessionB, event('tool/call', 1200, {
    turn: 1, step: 1, callId: 'x1', name: 'glob', arguments: '{"pattern":"**/*.md"}',
  }))
  state = monitor.publicState()
  assert.equal(state.activeSessionCount, 1)
  assert.equal(state.currentSession.id, 'b')
  assert.equal(state.currentSession.label, 'Beta 项目')
  assert.equal(state.currentSession.currentTool.action, '查找 **/*.md')
  assert.equal(state.sessions[0].id, 'b')
  assert.equal(state.sessions[1].id, 'a')

  monitor.onSessionEvent(sessionB, event('turn/end', 2000, { turn: 1 }))
  // Session A still has an event history; with both idle, most recent event wins.
  monitor.onSessionEvent(sessionA, event('session/title', 3000, { title: 'Alpha 项目' }))
  state = monitor.publicState()
  assert.equal(state.currentSession.id, 'a')

  dispose()
  state = monitor.publicState()
  assert.equal(state.sessions.length, 0)
})
