// Automatic per-session progress monitor for DSH.
//
// It listens to every live session's event stream (all projects/conversations)
// and derives a task view from turn/step/tool/todo events. No special tool
// calls are needed: installing and enabling the plugin is enough.
import path from 'node:path'

const MAX_GLOBAL_EVENTS = 400
const MAX_SESSION_TOOLS = 200

function nowMs() {
  return Date.now()
}

function safeParse(raw) {
  if (raw && typeof raw === 'object') return raw
  if (typeof raw !== 'string') return {}
  try {
    const value = JSON.parse(raw)
    return value && typeof value === 'object' ? value : {}
  } catch {
    return {}
  }
}

function trim(text, max = 100) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (value.length <= max) return value
  return value.slice(0, max - 1) + '…'
}

function firstArg(args, keys) {
  for (const key of keys) {
    const value = args[key]
    if (value !== undefined && value !== null && value !== '') return value
  }
  return undefined
}

function shortPath(value) {
  if (!value) return ''
  const text = String(value)
  const base = path.basename(text)
  return base || text
}

/** Human-friendly description of a DSH tool call. */
export function describeToolCall(name, argsRaw) {
  const tool = String(name || 'tool')
  const args = safeParse(argsRaw)
  const command = firstArg(args, ['command', 'script', 'cmd', 'code'])
  if (['bash', 'ops_bash', 'pwsh', 'pwsh_tool', 'terminal', 'shell'].includes(tool) && command) {
    return `终端：${trim(String(command).split('\n')[0], 90)}`
  }
  if (['read', 'read_file', 'fs_read', 'ops_inspect_local_file'].includes(tool)) {
    const file = firstArg(args, ['file_path', 'path', 'files', 'file'])
    return file ? `读取 ${Array.isArray(file) ? file.map(shortPath).join(', ') : shortPath(file)}` : '读取文件'
  }
  if (['write', 'write_file', 'fs_write'].includes(tool)) {
    const file = firstArg(args, ['file_path', 'path', 'file'])
    return file ? `写入 ${shortPath(file)}` : '写入文件'
  }
  if (['edit', 'edit_file', 'str_replace_editor', 'str_replace'].includes(tool)) {
    const file = firstArg(args, ['file_path', 'path', 'file'])
    return file ? `编辑 ${shortPath(file)}` : '编辑文件'
  }
  if (['grep', 'ops_grep', 'search', 'fs_search'].includes(tool)) {
    const pattern = firstArg(args, ['pattern', 'query', 'regex', 'path'])
    return pattern ? `搜索 ${trim(String(pattern), 70)}` : '搜索'
  }
  if (['glob', 'ops_glob', 'find_files'].includes(tool)) {
    const pattern = firstArg(args, ['pattern', 'query'])
    return pattern ? `查找 ${trim(String(pattern), 70)}` : '查找文件'
  }
  if (tool === 'web_search') {
    const query = firstArg(args, ['queries', 'query', 'q'])
    if (Array.isArray(query)) return `网页搜索：${trim(query.join('；'), 80)}`
    return query ? `网页搜索：${trim(String(query), 80)}` : '网页搜索'
  }
  if (tool === 'web_fetch') {
    const url = firstArg(args, ['url', 'uri'])
    return url ? `抓取 ${trim(String(url), 80)}` : '抓取网页'
  }
  if (tool === 'todo_write') return '更新任务计划'
  if (tool.startsWith('longstatus_')) {
    if (tool === 'longstatus_start_download') {
      const url = firstArg(args, ['url'])
      const dest = firstArg(args, ['destination'])
      return `下载 ${shortPath(dest || String(url || ''))}`
    }
    if (tool === 'longstatus_cancel_download') return '取消下载'
    if (tool === 'longstatus_wait_any' || tool === 'longstatus_wait_download') return '等待下载进度'
    return '查看下载进度'
  }
  if (tool.startsWith('subagent')) {
    const desc = firstArg(args, ['description', 'prompt', 'task'])
    return desc ? `子任务：${trim(String(desc), 80)}` : '启动子任务'
  }
  if (tool === 'ask_user_question') return '等待用户回答'
  if (tool === 'schedule_create' || tool === 'schedule_update' || tool === 'schedule_delete') return '管理定时提醒'
  if (tool === 'create_goal' || tool === 'update_goal' || tool === 'get_goal') return '管理长期目标'
  if (tool.startsWith('cc_')) return '控制电脑'
  if (tool.startsWith('vision_')) return '查看图像'
  if (tool.startsWith('present')) return '展示文件'
  const brief = firstArg(args, ['url', 'file_path', 'path', 'pattern', 'query', 'command', 'description', 'reason', 'prompt', 'text'])
  return brief ? `${tool}：${trim(String(brief), 80)}` : tool
}

function normalizeTodos(raw) {
  if (!Array.isArray(raw)) return []
  const out = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const content = String(item.content ?? '').trim()
    if (!content) continue
    const status = ['pending', 'in_progress', 'completed'].includes(item.status) ? item.status : 'pending'
    out.push({ content, status })
  }
  return out
}

function sessionIdOf(session) {
  return session?.id || session?.header?.id || null
}

function sessionCwdOf(session, previous = '') {
  const cwd = session?.header?.cwd
  return typeof cwd === 'string' && cwd ? cwd : previous
}

function createSessionState(id, cwd = '') {
  return {
    id,
    cwd,
    title: '',
    status: 'idle', // idle | running
    turn: null,
    step: null,
    turnStartedAt: null,
    turnEndedAt: null,
    stepStartedAt: null,
    lastEventAt: 0,
    lastAssistantAt: null,
    goal: null,
    tools: [],
    turnTools: { total: 0, done: 0, failed: 0, running: 0 },
    failedCalls: new Map(), // tool signature -> { count, at, error }
    lastAlert: null,
    todos: [],
    todoMeta: new Map(), // content -> { startedAt, completedAt }
    todoDurations: [],
  }
}

export class SessionMonitor {
  constructor(options = {}) {
    this.now = typeof options.now === 'function' ? options.now : nowMs
    this.sessions = new Map()
    this.events = []
    this.alerts = []
    this.sequence = 0
    this.alertSequence = 0
    this.toolStallThresholdMs = Math.max(100, Number(options.toolStallThresholdMs) || 15000)
    this._timer = null
  }

  attach(ctx) {
    const disposers = []
    if (ctx && typeof ctx.on === 'function') {
      try {
        disposers.push(ctx.on('session/event', (session, event) => this.onSessionEvent(session, event)))
      } catch (err) {
        console.error('[longstatus-monitor] session/event listener failed:', err)
      }
      try {
        disposers.push(ctx.on('session/disposed', (session) => this.onSessionDisposed(session)))
      } catch (err) {
        console.error('[longstatus-monitor] session/disposed listener failed:', err)
      }
    }
    this._seedFromLiveSessions(ctx)
    this._timer = setInterval(() => {
      try {
        this.tick()
      } catch (err) {
        console.error('[longstatus-monitor] stall check failed:', err)
      }
    }, 1000)
    this._timer.unref?.()
    return () => {
      if (this._timer) clearInterval(this._timer)
      this._timer = null
      for (const dispose of disposers) {
        try {
          if (typeof dispose === 'function') dispose()
        } catch {}
      }
      this.sessions.clear()
      this.events = []
      this.alerts = []
    }
  }

  _seedFromLiveSessions(ctx) {
    let sessionsService
    let projections
    let titleService
    try {
      sessionsService = typeof ctx.get === 'function' ? ctx.get('sessions') : ctx.sessions
    } catch {}
    try {
      projections = typeof ctx.get === 'function' ? ctx.get('sessionProjections') : ctx.sessionProjections
    } catch {}
    try {
      titleService = typeof ctx.get === 'function' ? ctx.get('sessionTitle') : ctx.sessionTitle
    } catch {}
    let list = []
    try {
      list = sessionsService?.list?.() || []
    } catch {
      list = []
    }
    for (const session of list) {
      const id = sessionIdOf(session)
      if (!id) continue
      const state = this._ensureSession(id, session)
      try {
        let title = ''
        if (titleService && typeof titleService.get === 'function') {
          const value = titleService.get(session)
          if (typeof value === 'string') title = value
          else if (value && typeof value.title === 'string') title = value.title
        }
        if (!title && projections && typeof projections.stateOf === 'function') {
          const value = projections.stateOf(session, 'title')
          if (typeof value === 'string') title = value
          else if (value && typeof value.title === 'string') title = value.title
        }
        if (title) state.title = title
      } catch {}
      try {
        if (projections && typeof projections.stateOf === 'function') {
          const todos = projections.stateOf(session, 'todos')
          if (Array.isArray(todos)) state.todos = normalizeTodos(todos)
        }
      } catch {}
    }
  }

  _ensureSession(id, session = null) {
    let state = this.sessions.get(id)
    if (!state) {
      state = createSessionState(id, sessionCwdOf(session))
      this.sessions.set(id, state)
    } else if (session) {
      state.cwd = sessionCwdOf(session, state.cwd)
    }
    return state
  }

  _stateOf(session) {
    const id = sessionIdOf(session)
    if (!id) return null
    return this._ensureSession(id, session)
  }

  _label(state) {
    if (state.title) return state.title
    if (state.cwd) return path.basename(state.cwd) || state.cwd
    return `会话 ${state.id.slice(0, 8)}`
  }

  _pushEvent(state, type, tone, text, at) {
    this.events.push({
      t: Number.isFinite(at) ? at : this.now(),
      type,
      tone,
      sessionId: state.id,
      sessionTitle: this._label(state),
      text,
    })
    if (this.events.length > MAX_GLOBAL_EVENTS) {
      this.events.splice(0, this.events.length - MAX_GLOBAL_EVENTS)
    }
  }

  _pushAlert(state, type, tone, text, at) {
    this.alertSequence += 1
    const alert = {
      id: this.alertSequence,
      t: Number.isFinite(at) ? at : this.now(),
      type,
      tone,
      text,
      sessionId: state.id,
      sessionTitle: this._label(state),
    }
    state.lastAlert = alert
    this.alerts.push(alert)
    if (this.alerts.length > 100) this.alerts.splice(0, this.alerts.length - 100)
    return alert
  }

  /**
   * Detect generic (non-download) tools that have not returned for a long time.
   * There is no structured progress stream for arbitrary tools, so this is a
   * conservative "no result yet" stall hint, not proof that the tool is hung.
   */
  tick(now = this.now()) {
    for (const state of this.sessions.values()) {
      if (state.status !== 'running') continue
      for (const call of state.tools) {
        if (call.status !== 'running' || call.stalled) continue
        const elapsed = Math.max(0, now - call.startedAt)
        if (elapsed < this.toolStallThresholdMs) continue
        call.stalled = true
        call.stalledAt = now
        state.lastEventAt = Math.max(state.lastEventAt, now)
        const text = `长时间无结果：${call.action} 已运行 ${(elapsed / 1000).toFixed(1)}s（可能仍在执行）`
        this._pushEvent(state, 'tool/stall', 'warn', text, now)
        this._pushAlert(state, 'stall', 'warn', text, now)
      }
    }
  }

  onSessionDisposed(session) {
    const id = sessionIdOf(session)
    if (id) this.sessions.delete(id)
  }

  _errorTextOf(data, call) {
    try {
      const message = data?.message
      if (message && message.isError) {
        const content = Array.isArray(message.content) ? message.content : []
        const text = content.map((item) => item?.text || '').join(' ').trim()
        if (text) return trim(text, 160)
      }
      if (data?.error) {
        if (typeof data.error === 'string') return trim(data.error, 160)
        if (data.error.message) return trim(data.error.message, 160)
      }
    } catch {}
    return call ? `${call.name} 执行失败` : '工具执行失败'
  }

  _updateTodoTiming(state, todos, at) {
    const previous = new Map(state.todos.map((item) => [item.content, item]))
    const nextMeta = new Map()
    for (const item of todos) {
      const meta = state.todoMeta.get(item.content) || { startedAt: null, completedAt: null }
      const old = previous.get(item.content)
      if (item.status === 'in_progress') {
        if (!meta.startedAt || (old && old.status === 'pending')) meta.startedAt = at
        meta.completedAt = null
      } else if (item.status === 'completed') {
        if (meta.startedAt && !meta.completedAt) {
          meta.completedAt = at
          state.todoDurations.push(Math.max(0, at - meta.startedAt))
        }
      } else {
        // pending
        if (old && old.status !== 'pending') {
          meta.startedAt = null
          meta.completedAt = null
        }
      }
      nextMeta.set(item.content, meta)
    }
    state.todoMeta = nextMeta
    state.todos = todos
  }

  onSessionEvent(session, event) {
    const state = this._stateOf(session)
    if (!state || !event || typeof event !== 'object') return
    const type = String(event.type || '')
    const data = event.data && typeof event.data === 'object' ? event.data : {}
    const at = Number.isFinite(event.time) ? event.time : this.now()
    state.lastEventAt = at
    if (session) state.cwd = sessionCwdOf(session, state.cwd)

    if (type === 'turn/start') {
      state.status = 'running'
      state.turn = data.turn ?? state.turn
      state.turnStartedAt = at
      state.turnEndedAt = null
      state.step = null
      state.stepStartedAt = null
      state.tools = []
      state.turnTools = { total: 0, done: 0, failed: 0, running: 0 }
      state.todos = []
      state.todoMeta = new Map()
      state.todoDurations = []
      this._pushEvent(state, 'turn/start', 'info', '开始新一轮任务', at)
      return
    }
    if (type === 'turn/end') {
      state.status = 'idle'
      state.turnEndedAt = at
      for (const call of state.tools) {
        if (call.status === 'running') {
          call.status = 'done'
          call.endedAt = at
          call.durationMs = Math.max(0, at - call.startedAt)
        }
      }
      state.turnTools.running = 0
      const elapsed = state.turnStartedAt ? Math.max(0, at - state.turnStartedAt) : 0
      this._pushEvent(
        state,
        'turn/end',
        'ok',
        `本轮结束：${state.turnTools.done + state.turnTools.failed} 个工具步骤，用时 ${(elapsed / 1000).toFixed(1)}s`,
        at,
      )
      return
    }
    if (type === 'step/start') {
      if (state.status !== 'running') state.status = 'running'
      if (state.turn == null) state.turn = data.turn ?? null
      if (state.turnStartedAt == null) state.turnStartedAt = at
      state.step = data.step ?? state.step
      state.stepStartedAt = at
      return
    }
    if (type === 'step/end') {
      return
    }
    if (type === 'assistant/message') {
      if (state.status !== 'running') state.status = 'running'
      if (state.turn == null) state.turn = data.turn ?? null
      if (state.turnStartedAt == null) state.turnStartedAt = at
      state.lastAssistantAt = at
      return
    }
    if (type === 'tool/call') {
      if (state.status !== 'running') state.status = 'running'
      if (state.turn == null) state.turn = data.turn ?? null
      if (state.turnStartedAt == null) state.turnStartedAt = at
      state.step = data.step ?? state.step
      const name = String(data.name || 'tool')
      const action = describeToolCall(name, data.arguments)
      const callId = data.callId || `call_${++this.sequence}`
      const rawArguments =
        typeof data.arguments === 'string' ? data.arguments : JSON.stringify(data.arguments ?? {})
      const signature = `${name}\u0000${rawArguments}`
      const previous = state.failedCalls.get(signature)
      const attempt =
        previous && at - previous.at <= 10 * 60 * 1000 ? (previous.count || 1) + 1 : 1
      state.tools.push({
        callId,
        name,
        action,
        signature,
        attempt,
        stalled: false,
        startedAt: at,
        endedAt: null,
        durationMs: null,
        status: 'running',
        error: null,
      })
      if (state.tools.length > MAX_SESSION_TOOLS) state.tools.shift()
      state.turnTools.total += 1
      state.turnTools.running += 1
      this._pushEvent(state, 'tool/call', 'info', action, at)
      if (attempt > 1) {
        const retryText = `正在重试：${action}（第 ${attempt} 次）`
        this._pushEvent(state, 'tool/retry', 'warn', retryText, at)
        this._pushAlert(state, 'retry', 'warn', retryText, at)
      }
      return
    }
    if (type === 'tool/result') {
      const callId = data?.message?.toolCallId || data?.message?.source?.callId || data?.callId
      let call = null
      for (let i = state.tools.length - 1; i >= 0; i -= 1) {
        if (state.tools[i].callId === callId) {
          call = state.tools[i]
          break
        }
      }
      if (!call) return
      const isError = Boolean(data?.message?.isError || data?.error)
      call.endedAt = at
      call.durationMs = Math.max(0, at - call.startedAt)
      call.status = isError ? 'error' : 'done'
      state.turnTools.running = Math.max(0, state.turnTools.running - 1)
      if (isError) {
        call.error = this._errorTextOf(data, call)
        state.turnTools.failed += 1
        if (call.signature) {
          state.failedCalls.set(call.signature, {
            count: call.attempt || 1,
            at,
            error: call.error,
          })
        }
        const text =
          `工具失败：${call.action}${call.attempt > 1 ? `（第 ${call.attempt} 次）` : ''}` +
          `${call.stalled ? '（已长时间无结果）' : ''}：${call.error}`
        this._pushEvent(state, 'tool/error', 'error', text, at)
        this._pushAlert(state, 'failure', 'error', text, at)
      } else {
        if (call.signature) state.failedCalls.delete(call.signature)
        state.turnTools.done += 1
        if (call.stalled) {
          const recovered = `已恢复：${call.action} 完成（总用时 ${(call.durationMs / 1000).toFixed(1)}s）`
          this._pushEvent(state, 'tool/recovered', 'ok', recovered, at)
          this._pushAlert(state, 'recovered', 'ok', recovered, at)
        }
        if (call.durationMs >= 2000) {
          this._pushEvent(state, 'tool/done', 'ok', `${call.action} 完成（${(call.durationMs / 1000).toFixed(1)}s）`, at)
        }
        if (call.durationMs >= 10000 && !call.stalled) {
          this._pushAlert(state, 'milestone', 'ok', `已完成：${call.action}（用时 ${(call.durationMs / 1000).toFixed(1)}s）`, at)
        }
      }
      return
    }
    if (type === 'todo/write') {
      const todos = normalizeTodos(data.todos)
      this._updateTodoTiming(state, todos, at)
      const completed = todos.filter((item) => item.status === 'completed').length
      this._pushEvent(state, 'todo', 'info', `任务计划已更新：已完成 ${completed}/${todos.length}`, at)
      return
    }
    if (type === 'goal/change') {
      const objective = data?.goal?.objective || data?.objective
      if (typeof objective === 'string' && objective.trim()) {
        state.goal = objective.trim()
        this._pushEvent(state, 'goal', 'info', `长期目标：${trim(state.goal, 80)}`, at)
      }
      return
    }
    if (type === 'session/title') {
      if (typeof data.title === 'string' && data.title.trim()) state.title = data.title.trim()
      return
    }
    if (type === 'working-directory/change') {
      const cwd = data.cwd || data.path || data.directory || data.workingDirectory
      if (typeof cwd === 'string' && cwd) state.cwd = cwd
      return
    }
    if (type === 'job/registered' || type === 'job/settled') {
      // Background jobs are visible through their tool calls; keep lastEventAt fresh.
      return
    }
  }

  _todoEtaSeconds(state, items, now) {
    if (!items.length) return null
    const pending = items.filter((item) => item.status === 'pending').length
    const active = items.filter((item) => item.status === 'in_progress')
    if (!active.length && pending === 0) return 0
    if (!state.todoDurations.length) return null
    const average = state.todoDurations.reduce((sum, value) => sum + value, 0) / state.todoDurations.length
    let remaining = pending * average
    for (const item of active) {
      const meta = state.todoMeta.get(item.content)
      const elapsed = meta && meta.startedAt ? Math.max(0, now - meta.startedAt) : 0
      remaining += Math.max(0, average - elapsed)
    }
    return Math.max(0, Math.round(remaining / 1000))
  }

  _sessionSnapshot(state, now) {
    const items = state.todos.map((item) => {
      const meta = state.todoMeta.get(item.content)
      return {
        content: item.content,
        status: item.status,
        elapsedMs: item.status === 'in_progress' && meta && meta.startedAt ? Math.max(0, now - meta.startedAt) : null,
      }
    })
    const completed = items.filter((item) => item.status === 'completed').length
    const inProgress = items.filter((item) => item.status === 'in_progress').length
    const pending = items.filter((item) => item.status === 'pending').length
    const total = items.length
    const currentTodo = items.find((item) => item.status === 'in_progress') || null
    let currentTool = null
    if (state.status === 'running') {
      for (let i = state.tools.length - 1; i >= 0; i -= 1) {
        if (state.tools[i].status === 'running') {
          currentTool = state.tools[i]
          break
        }
      }
    }
    const turnElapsedMs = state.turnStartedAt
      ? Math.max(0, (state.status === 'running' ? now : state.turnEndedAt || now) - state.turnStartedAt)
      : null
    const currentToolElapsedMs = currentTool ? Math.max(0, now - currentTool.startedAt) : null
    const etaSeconds = this._todoEtaSeconds(state, items, now)
    const percent = total > 0 ? completed / total : null

    // Automatic fallback progress for sessions without a todo plan. It counts
    // observed tool steps plus one "current / wrap-up" step, so the widget can
    // always show an x/y estimate. This is explicitly labelled as estimated
    // (not an agent-authored plan) and never uses future knowledge.
    let fallbackPlan = null
    if (state.turnStartedAt != null || state.tools.length > 0 || state.status === 'running') {
      const runningTools = state.tools.filter((tool) => tool.status === 'running')
      const finishedTools = state.tools.filter((tool) => tool.status !== 'running').length
      const autoItems = state.tools.map((tool) => ({
        content: tool.action,
        status: tool.status === 'running' ? 'in_progress' : tool.status === 'error' ? 'error' : 'completed',
        elapsedMs: tool.status === 'running' ? Math.max(0, now - tool.startedAt) : null,
      }))
      let autoCompleted
      let autoTotal
      let autoInProgress
      if (state.status === 'running') {
        if (runningTools.length === 0) {
          autoItems.push({
            content: state.tools.length === 0 ? '处理任务中…' : '整理结果（等待下一步）',
            status: 'in_progress',
            elapsedMs: state.lastAssistantAt ? Math.max(0, now - state.lastAssistantAt) : null,
          })
        }
        autoCompleted = finishedTools
        autoTotal = finishedTools + Math.max(runningTools.length, 1)
        autoInProgress = Math.max(runningTools.length, 1)
      } else {
        if (!autoItems.length) {
          autoItems.push({ content: '本轮任务', status: 'completed', elapsedMs: null })
        } else {
          autoItems.push({ content: '整理结果（本轮结束）', status: 'completed', elapsedMs: null })
        }
        autoCompleted = autoItems.length
        autoTotal = autoItems.length
        autoInProgress = 0
      }
      const autoCurrent = autoItems.find((item) => item.status === 'in_progress') || null
      fallbackPlan = {
        source: 'auto',
        label: '自动步骤',
        total: autoTotal,
        completed: autoCompleted,
        inProgress: autoInProgress,
        pending: Math.max(0, autoTotal - autoCompleted - autoInProgress),
        percent: autoTotal > 0 ? autoCompleted / autoTotal : null,
        current: autoCurrent ? { content: autoCurrent.content, elapsedMs: autoCurrent.elapsedMs } : null,
        etaSeconds: null,
        items: autoItems,
      }
    }

    let currentAction = '空闲'
    if (state.status === 'running') {
      currentAction = currentTool ? currentTool.action : '模型处理中…'
    }
    return {
      id: state.id,
      title: state.title || '',
      label: this._label(state),
      cwd: state.cwd || '',
      project: state.cwd ? path.basename(state.cwd) || state.cwd : '',
      status: state.status === 'running' ? 'running' : 'idle',
      statusLabel: state.status === 'running' ? '进行中' : '空闲',
      turn: state.turn,
      step: state.step,
      goal: state.goal,
      lastAlert: state.lastAlert ? { ...state.lastAlert } : null,
      lastEventAt: state.lastEventAt,
      lastAssistantAt: state.lastAssistantAt,
      turnElapsedMs,
      currentAction,
      currentTool: currentTool
        ? { name: currentTool.name, action: currentTool.action, elapsedMs: currentToolElapsedMs }
        : null,
      turnTools: { ...state.turnTools },
      todo: {
        total,
        completed,
        inProgress,
        pending,
        percent,
        current: currentTodo
          ? { content: currentTodo.content, elapsedMs: currentTodo.elapsedMs }
          : null,
        etaSeconds,
        items,
      },
      fallbackPlan,
      progress: percent,
    }
  }

  publicState() {
    const now = this.now()
    try {
      this.tick(now)
    } catch (err) {
      console.error('[longstatus-monitor] stall check failed:', err)
    }
    const sessions = Array.from(this.sessions.values()).map((state) => this._sessionSnapshot(state, now))
    sessions.sort((a, b) => {
      const ar = a.status === 'running' ? 0 : 1
      const br = b.status === 'running' ? 0 : 1
      if (ar !== br) return ar - br
      return (b.lastEventAt || 0) - (a.lastEventAt || 0)
    })
    const running = sessions.filter((item) => item.status === 'running')
    const current =
      running[0] ||
      sessions.find((item) => item.lastEventAt > 0) ||
      null
    const totals = sessions.reduce(
      (acc, item) => {
        acc.sessions += 1
        acc.todos += item.todo.total
        acc.completed += item.todo.completed
        acc.inProgress += item.todo.inProgress
        acc.pending += item.todo.pending
        return acc
      },
      { sessions: 0, todos: 0, completed: 0, inProgress: 0, pending: 0 },
    )
    return {
      updatedAt: now,
      currentSessionId: current ? current.id : null,
      currentSession: current,
      activeSessionCount: running.length,
      sessions,
      totals,
      alerts: this.alerts.slice(-50),
      events: this.events.slice(-300),
    }
  }
}
