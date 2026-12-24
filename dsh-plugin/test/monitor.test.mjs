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
  assert.equal(state.currentSession.todo.etaSeconds, null)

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

test('session monitor always provides an automatic x/y plan without todo', () => {
  let now = 1000
  const monitor = new SessionMonitor({ now: () => now })
  const session = makeSession('s-auto', 'C:/work/auto-plan')
  monitor.onSessionEvent(session, event('turn/start', 1000, { turn: 1 }))
  let state = monitor.publicState()
  assert.equal(state.currentSession.todo.total, 0)
  assert.equal(state.currentSession.fallbackPlan.source, 'auto')
  assert.equal(state.currentSession.fallbackPlan.total, 1)
  assert.equal(state.currentSession.fallbackPlan.completed, 0)
  assert.match(state.currentSession.fallbackPlan.current.content, /处理任务中/)

  monitor.onSessionEvent(session, event('tool/call', 2000, {
    turn: 1, step: 1, callId: 'a1', name: 'ops_bash', arguments: '{"command":"npm test"}',
  }))
  state = monitor.publicState()
  assert.equal(state.currentSession.fallbackPlan.total, 1)
  assert.equal(state.currentSession.fallbackPlan.completed, 0)
  assert.equal(state.currentSession.fallbackPlan.current.content, '终端：npm test')

  monitor.onSessionEvent(session, event('tool/result', 3000, {
    turn: 1, step: 1, message: { toolCallId: 'a1', content: [{ type: 'text', text: 'ok' }] },
  }))
  state = monitor.publicState()
  assert.equal(state.currentSession.fallbackPlan.completed, 1)
  assert.equal(state.currentSession.fallbackPlan.total, 2)
  assert.equal(state.currentSession.fallbackPlan.percent, 0.5)
  assert.match(state.currentSession.fallbackPlan.current.content, /整理结果/)

  monitor.onSessionEvent(session, event('tool/call', 3100, {
    turn: 1, step: 2, callId: 'a2', name: 'read', arguments: '{"file_path":"C:/work/auto-plan/README.md"}',
  }))
  state = monitor.publicState()
  assert.equal(state.currentSession.fallbackPlan.completed, 1)
  assert.equal(state.currentSession.fallbackPlan.total, 2)
  assert.equal(state.currentSession.fallbackPlan.current.content, '读取 README.md')

  monitor.onSessionEvent(session, event('tool/result', 4000, {
    turn: 1, step: 2, message: { toolCallId: 'a2', content: [{ type: 'text', text: 'ok' }] },
  }))
  state = monitor.publicState()
  assert.equal(state.currentSession.fallbackPlan.completed, 2)
  assert.equal(state.currentSession.fallbackPlan.total, 3)
  assert.equal(state.currentSession.fallbackPlan.percent, 2 / 3)

  monitor.onSessionEvent(session, event('turn/end', 5000, { turn: 1, reason: { kind: 'completed' } }))
  state = monitor.publicState()
  assert.equal(state.currentSession.fallbackPlan.id, undefined)
  assert.equal(state.currentSession.fallbackPlan.total, 3)
  assert.equal(state.currentSession.fallbackPlan.completed, 3)
  assert.equal(state.currentSession.fallbackPlan.percent, 1)
  assert.ok(state.currentSession.fallbackPlan.items.some((item) => /本轮结束/.test(item.content)))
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
