// Automatic per-session progress monitor for DSH.
//
// It listens to every live session's event stream (all projects/conversations)
// and derives a task view from turn/step/tool/todo events. No special tool
// calls are needed: installing and enabling the plugin is enough.
import path from 'node:path'

const MAX_GLOBAL_EVENTS = 400
const MAX_SESSION_TOOLS = 200
const DEFAULT_TODO_ESTIMATE_MS = 30000
const DEFAULT_MODEL_ESTIMATE_MS = 20000
const DEFAULT_TODO_SPLIT_MS = 90000
const DEFAULT_TODO_SPLIT_TOOLS = 3

function assistantTextOf(data) {
  const content = data && data.message && data.message.content
  if (!Array.isArray(content)) return ''
  return content
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join(' ')
    .trim()
}

function median(values) {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b)
  if (!sorted.length) return null
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle]
}

// When a phase exceeds its rough estimate, keep giving the user a refreshed
// estimate instead of leaving a red "exceeded" bar with no remaining time.
function extendedEstimateMs(elapsedMs, baseMs) {
  return Math.max(baseMs * 2, Math.ceil(elapsedMs * 1.5))
}

// Re-estimate only when the current estimate has actually been reached. The
// new total then stays fixed (and the remaining time counts down) until it is
// reached again; a long task can therefore be re-estimated again and again.
function refreshEstimate(holder, elapsedMs, baseMs) {
  let totalMs = Number.isFinite(holder && holder.reestimatedTotalMs) ? holder.reestimatedTotalMs : baseMs
  let reestimated = Number.isFinite(holder && holder.reestimatedTotalMs)
  let estimateCount =
    Number.isFinite(holder && holder.estimateCount) && holder.estimateCount >= 1
      ? holder.estimateCount
      : reestimated
        ? 2
        : 1
  if (!Number.isFinite(elapsedMs)) return { totalMs, reestimated, estimateCount }
  while (elapsedMs >= totalMs) {
    totalMs = extendedEstimateMs(elapsedMs, baseMs)
    estimateCount += 1
    if (holder) {
      holder.reestimatedTotalMs = totalMs
      holder.estimateCount = estimateCount
    }
    reestimated = true
  }
  if (holder && !Number.isFinite(holder.estimateCount)) holder.estimateCount = estimateCount
  return { totalMs, reestimated, estimateCount }
}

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
    todoMeta: new Map(), // content -> { startedAt, completedAt, durationMs, toolCount }
    todoDurations: [],
    modelPhase: {
      active: false,
      attemptId: null,
      startedAt: null,
      firstChunkAt: null,
      lastChunkAt: null,
      chunkCount: 0,
      textChars: 0,
      reasoningChars: 0,
      toolCallChars: 0,
      lastDurationMs: null,
      lastFirstChunkMs: null,
      reestimatedTotalMs: null,
      estimateCount: 1,
    },
    modelDurations: [],
    lastAssistantTextAt: null,
    narrationRequiredAt: null,
    narrationNudgedAt: null,
    lastProblem: null,
    lastRecovery: null,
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
    this.todoSplitThresholdMs = Math.max(1, Number(options.todoSplitThresholdMs) || DEFAULT_TODO_SPLIT_MS)
    this.todoSplitToolThreshold = Math.max(
      1,
      Math.floor(Number(options.todoSplitToolThreshold) || DEFAULT_TODO_SPLIT_TOOLS),
    )
    this.defaultTodoEstimateMs = Math.max(1000, Number(options.defaultTodoEstimateMs) || DEFAULT_TODO_ESTIMATE_MS)
    this.defaultModelEstimateMs = Math.max(1000, Number(options.defaultModelEstimateMs) || DEFAULT_MODEL_ESTIMATE_MS)
    this.narrationThresholdMs = Math.max(1000, Number(options.narrationThresholdMs) || 10000)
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
      try {
        disposers.push(ctx.on('agent/assistant-stream', (payload) => this.onAssistantStream(payload)))
      } catch (err) {
        console.error('[longstatus-monitor] agent/assistant-stream listener failed:', err)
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

  _resetModelPhase(state) {
    const previous = state.modelPhase || {}
    state.modelPhase = {
      active: false,
      attemptId: null,
      startedAt: null,
      firstChunkAt: null,
      lastChunkAt: null,
      chunkCount: 0,
      textChars: 0,
      reasoningChars: 0,
      toolCallChars: 0,
      lastDurationMs: previous.lastDurationMs ?? null,
      lastFirstChunkMs: previous.lastFirstChunkMs ?? null,
      reestimatedTotalMs: null,
      estimateCount: 1,
    }
  }

  _startModelPhase(state, at, attemptId = null) {
    const phase = state.modelPhase
    if (!phase || !phase.active) {
      this._resetModelPhase(state)
      Object.assign(state.modelPhase, { active: true, attemptId, startedAt: at })
      return
    }
    if (attemptId && phase.attemptId === null) {
      phase.attemptId = attemptId
      return
    }
    if (attemptId && phase.attemptId === attemptId) return
    if (!attemptId && phase.attemptId === null) return
    this._finishModelPhase(state, at)
    this._resetModelPhase(state)
    Object.assign(state.modelPhase, { active: true, attemptId, startedAt: at })
  }

  _finishModelPhase(state, at) {
    const phase = state.modelPhase
    if (!phase || !phase.active) return
    const duration = Math.max(0, at - phase.startedAt)
    phase.active = false
    phase.lastDurationMs = duration
    phase.lastFirstChunkMs = phase.firstChunkAt ? Math.max(0, phase.firstChunkAt - phase.startedAt) : null
    state.modelDurations.push(duration)
    if (state.modelDurations.length > 20) state.modelDurations.splice(0, state.modelDurations.length - 20)
  }

  onAssistantStream(payload) {
    if (!payload || typeof payload !== 'object') return
    const frame = payload.frame
    if (!frame || typeof frame !== 'object') return
    const agent = payload.agent
    const session = agent && typeof agent === 'object' ? agent.session : null
    const attemptId = typeof frame.attemptId === 'string' ? frame.attemptId : null
    let id = sessionIdOf(session)
    if (!id && attemptId) {
      const split = attemptId.lastIndexOf(':')
      if (split > 0) id = attemptId.slice(0, split)
    }
    if (!id) return
    const state = this._ensureSession(id, session || null)
    const at = this.now()
    if (state.status !== 'running') {
      state.status = 'running'
      if (state.turnStartedAt == null) state.turnStartedAt = at
    }
    state.lastEventAt = Math.max(state.lastEventAt, at)
    if (typeof frame.turn === 'number') state.turn = frame.turn
    if (typeof frame.step === 'number') state.step = frame.step
    if (frame.type === 'start') {
      this._startModelPhase(state, at, attemptId)
      return
    }
    if (frame.type === 'chunk') {
      if (!state.modelPhase.active) this._startModelPhase(state, at, attemptId)
      else if (attemptId && !state.modelPhase.attemptId) state.modelPhase.attemptId = attemptId
      else if (attemptId && state.modelPhase.attemptId !== attemptId) this._startModelPhase(state, at, attemptId)
      const chunk = frame.chunk && typeof frame.chunk === 'object' ? frame.chunk : {}
      const chunkAt = Number.isFinite(frame.time) ? frame.time : at
      const phase = state.modelPhase
      phase.chunkCount += 1
      if (phase.firstChunkAt == null) phase.firstChunkAt = chunkAt
      phase.lastChunkAt = chunkAt
      if (chunk.type === 'tool-call-delta') {
        phase.toolCallChars += String(chunk.argumentsDelta || '').length + String(chunk.name || '').length
      } else if (chunk.type === 'text-delta') {
        phase.textChars += String(chunk.text || '').length
      } else if (chunk.type === 'reasoning-delta') {
        phase.reasoningChars += String(chunk.text || '').length
      } else if (typeof chunk.text === 'string') {
        phase.textChars += chunk.text.length
      }
      return
    }
    if (frame.type === 'end') this._finishModelPhase(state, at)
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
    if (type === 'failure' || type === 'stall') {
      state.lastProblem = { type, text, at: alert.t }
      state.lastRecovery = null
    } else if ((type === 'recovered' || type === 'milestone') && state.lastProblem) {
      state.lastRecovery = { type, text, at: alert.t }
    }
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
        this._requireNarration(state, now)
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
      const meta = state.todoMeta.get(item.content) || {
        startedAt: null,
        completedAt: null,
        durationMs: null,
        toolCount: 0,
        reestimatedTotalMs: null,
        estimateCount: 1,
      }
      const old = previous.get(item.content)
      if (item.status === 'in_progress') {
        if (!meta.startedAt || !old || old.status !== 'in_progress') {
          meta.startedAt = at
          meta.toolCount = 0
          meta.reestimatedTotalMs = null
          meta.estimateCount = 1
        }
        meta.completedAt = null
        meta.durationMs = null
      } else if (item.status === 'completed') {
        if (meta.startedAt && !meta.completedAt) {
          meta.completedAt = at
          meta.durationMs = Math.max(0, at - meta.startedAt)
          state.todoDurations.push(meta.durationMs)
        }
      } else {
        // pending
        if (old && old.status !== 'pending') {
          meta.startedAt = null
          meta.completedAt = null
          meta.durationMs = null
          meta.toolCount = 0
          meta.reestimatedTotalMs = null
          meta.estimateCount = 1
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
      this._resetModelPhase(state)
      state.lastAssistantTextAt = null
      state.narrationRequiredAt = null
      state.narrationNudgedAt = null
      state.lastProblem = null
      state.lastRecovery = null
      this._pushEvent(state, 'turn/start', 'info', '开始新一轮任务', at)
      return
    }
    if (type === 'turn/end') {
      this._finishModelPhase(state, at)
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
      this._startModelPhase(state, at, null)
      return
    }
    if (type === 'step/end') {
      return
    }
    if (type === 'assistant/message') {
      if (state.status !== 'running') state.status = 'running'
      if (state.turn == null) state.turn = data.turn ?? null
      if (state.turnStartedAt == null) state.turnStartedAt = at
      const assistantText = assistantTextOf(data)
      this._finishModelPhase(state, at)
      if (assistantText) {
        state.lastAssistantTextAt = at
        state.narrationRequiredAt = null
        state.narrationNudgedAt = null
      } else if (
        state.modelPhase.lastDurationMs != null &&
        state.modelPhase.lastDurationMs >= this.narrationThresholdMs
      ) {
        this._requireNarration(state, at)
      }
      state.lastAssistantAt = at
      return
    }
    if (type === 'tool/call') {
      if (state.status !== 'running') state.status = 'running'
      if (state.turn == null) state.turn = data.turn ?? null
      if (state.turnStartedAt == null) state.turnStartedAt = at
      this._finishModelPhase(state, at)
      state.stepStartedAt = null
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
        reestimatedTotalMs: null,
        estimateCount: 1,
      })
      if (state.tools.length > MAX_SESSION_TOOLS) state.tools.shift()
      state.turnTools.total += 1
      state.turnTools.running += 1
      if (name !== 'todo_write') {
        const activeTodo = state.todos.find((item) => item.status === 'in_progress')
        const activeMeta = activeTodo ? state.todoMeta.get(activeTodo.content) : null
        if (activeMeta) activeMeta.toolCount = (activeMeta.toolCount || 0) + 1
      }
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
        this._requireNarration(state, at)
      } else {
        if (call.signature) state.failedCalls.delete(call.signature)
        state.turnTools.done += 1
        if (call.attempt > 1) {
          const retrySuccess = `重试成功：${call.action}（第 ${call.attempt} 次，用时 ${(call.durationMs / 1000).toFixed(1)}s）`
          this._pushEvent(state, 'tool/recovered', 'ok', retrySuccess, at)
          this._pushAlert(state, 'recovered', 'ok', retrySuccess, at)
        } else if (call.stalled) {
          const recovered = `已恢复：${call.action} 完成（总用时 ${(call.durationMs / 1000).toFixed(1)}s）`
          this._pushEvent(state, 'tool/recovered', 'ok', recovered, at)
          this._pushAlert(state, 'recovered', 'ok', recovered, at)
        }
        if (call.durationMs >= 2000) {
          this._pushEvent(state, 'tool/done', 'ok', `${call.action} 完成（${(call.durationMs / 1000).toFixed(1)}s）`, at)
        }
        if (call.durationMs >= 10000 && !call.stalled && call.attempt <= 1) {
          this._pushAlert(state, 'milestone', 'ok', `已完成：${call.action}（用时 ${(call.durationMs / 1000).toFixed(1)}s）`, at)
        }
        if (call.stalled || call.durationMs >= this.narrationThresholdMs) {
          this._requireNarration(state, at)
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

  _todoBaselineMs(state) {
    const durations = state.todoDurations.filter((value) => Number.isFinite(value) && value >= 0)
    if (durations.length) {
      let samples = durations.slice()
      let outlierTrimmed = false
      if (samples.length >= 2) {
        const rest = samples.slice(1)
        const restMedian = median(rest)
        // The first todo is often setup-heavy; once later quick tasks complete,
        // stop letting that first long duration dominate every pending estimate.
        if (restMedian !== null && restMedian > 0 && samples[0] > restMedian * 2) {
          samples = rest
          outlierTrimmed = true
        }
      }
      const typical = median(samples)
      return {
        ms: Math.max(1000, typical === null ? 0 : typical),
        basis: 'todo-history',
        coarse: samples.length < 2,
        outlierTrimmed,
      }
    }
    const toolDurations = state.tools
      .map((call) => call.durationMs)
      .filter((value) => Number.isFinite(value) && value >= 0)
    if (toolDurations.length) {
      const typical = median(toolDurations)
      return {
        ms: Math.max(1000, typical === null ? 0 : typical),
        basis: 'tool-history',
        coarse: true,
        outlierTrimmed: false,
      }
    }
    return {
      ms: this.defaultTodoEstimateMs,
      basis: 'default',
      coarse: true,
      outlierTrimmed: false,
    }
  }

  _todoEstimate(state, items) {
    const baseline = this._todoBaselineMs(state)
    let pending = 0
    let remainingMs = 0
    let reestimated = false
    let estimateCount = 1
    for (const item of items) {
      if (item.status === 'pending') {
        pending += 1
        remainingMs += baseline.ms
      } else if (item.status === 'in_progress') {
        const elapsed = Number.isFinite(item.elapsedMs) ? item.elapsedMs : 0
        const expected = Number.isFinite(item.estimatedTotalMs) ? item.estimatedTotalMs : baseline.ms
        const itemCount = Number.isFinite(item.estimateCount) ? item.estimateCount : 1
        if (item.reestimated) reestimated = true
        estimateCount = Math.max(estimateCount, itemCount)
        remainingMs += Math.max(0, expected - elapsed)
      }
    }
    const hasOpenItems = pending > 0 || items.some((item) => item.status === 'in_progress')
    return {
      etaSeconds: hasOpenItems ? Math.max(0, Math.round(remainingMs / 1000)) : 0,
      typicalSeconds: Math.max(1, Math.round(baseline.ms / 1000)),
      etaBasis: baseline.basis,
      etaIsCoarse: baseline.coarse && hasOpenItems,
      etaReestimated: reestimated && hasOpenItems,
      etaEstimateCount: estimateCount,
    }
  }

  todoSplitAdvice(sessionId) {
    const state = this.sessions.get(sessionId)
    if (!state) return null
    const activeTodo = state.todos.find((item) => item.status === 'in_progress')
    if (!activeTodo) return null
    const meta = state.todoMeta.get(activeTodo.content)
    if (!meta || !meta.startedAt) return null
    const elapsedMs = Math.max(0, this.now() - meta.startedAt)
    const toolCount = meta.toolCount || 0
    const byTime = elapsedMs >= this.todoSplitThresholdMs
    const byTools = toolCount >= this.todoSplitToolThreshold
    if (!byTime && !byTools) return null
    return {
      content: activeTodo.content,
      elapsedMs,
      toolCount,
      reason: byTime ? 'time' : 'tools',
    }
  }

  _requireNarration(state, at) {
    const time = Number.isFinite(at) ? at : this.now()
    state.narrationRequiredAt = time
    state.narrationNudgedAt = null
  }

  narrationAdvice(sessionId) {
    const state = this.sessions.get(sessionId)
    if (!state || state.narrationRequiredAt == null) return null
    if (state.lastAssistantTextAt != null && state.lastAssistantTextAt >= state.narrationRequiredAt) return null
    if (state.narrationNudgedAt === state.narrationRequiredAt) return null
    return { requiredAt: state.narrationRequiredAt }
  }

  requestNarration(sessionId) {
    const advice = this.narrationAdvice(sessionId)
    if (!advice) return null
    const state = this.sessions.get(sessionId)
    state.narrationNudgedAt = advice.requiredAt
    return advice
  }

  _sessionSnapshot(state, now) {
    const baseline = this._todoBaselineMs(state)
    const typicalSeconds = Math.max(1, Math.round(baseline.ms / 1000))
    const items = state.todos.map((item) => {
      const meta = state.todoMeta.get(item.content)
      const toolCount = meta ? meta.toolCount || 0 : 0
      const elapsedMs =
        item.status === 'in_progress' && meta && meta.startedAt ? Math.max(0, now - meta.startedAt) : null
      const longRunning =
        item.status === 'in_progress' &&
        elapsedMs !== null &&
        (elapsedMs >= this.todoSplitThresholdMs || toolCount >= this.todoSplitToolThreshold)
      const baseMs = baseline.ms
      let effectiveMs = baseMs
      let reestimated = false
      let estimateCount = 1
      if (item.status === 'in_progress' && elapsedMs !== null) {
        const estimate = refreshEstimate(meta || {}, elapsedMs, baseMs)
        effectiveMs = estimate.totalMs
        reestimated = estimate.reestimated
        estimateCount = estimate.estimateCount
      }
      return {
        content: item.content,
        status: item.status,
        elapsedMs,
        durationMs:
          item.status === 'completed' && meta && meta.durationMs !== null && meta.durationMs !== undefined
            ? meta.durationMs
            : null,
        estimateSeconds:
          item.status === 'pending' || item.status === 'in_progress'
            ? Math.max(1, Math.round(effectiveMs / 1000))
            : null,
        estimatedTotalMs: item.status === 'completed' ? null : effectiveMs,
        estimateCount: item.status === 'completed' ? null : estimateCount,
        reestimated,
        toolCount,
        longRunning,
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
    const modelDurations = state.modelDurations.filter((value) => Number.isFinite(value) && value >= 0)
    const modelTypicalRaw = median(modelDurations)
    const modelTypicalMs =
      modelTypicalRaw !== null && modelTypicalRaw > 0 ? Math.max(1000, modelTypicalRaw) : this.defaultModelEstimateMs
    const modelTypicalIsCoarse = modelDurations.length < 2
    const modelPhase = state.modelPhase
    let modelElapsedMs = null
    if (state.status === 'running' && !currentTool) {
      const start =
        modelPhase && modelPhase.active && modelPhase.startedAt
          ? modelPhase.startedAt
          : state.stepStartedAt || state.lastEventAt || now
      modelElapsedMs = Math.max(0, now - start)
    }
    let stage = null
    if (state.status === 'running') {
      if (currentTool) {
        const sameTool = state.tools.filter(
          (call) => call.name === currentTool.name && Number.isFinite(call.durationMs),
        )
        const allTools = state.tools.filter((call) => Number.isFinite(call.durationMs))
        const samples = (sameTool.length ? sameTool : allTools).map((call) => call.durationMs)
        const typicalRaw = median(samples)
        const typicalMs =
          typicalRaw !== null && typicalRaw > 0 ? Math.max(1000, typicalRaw) : this.defaultTodoEstimateMs
        const elapsedMs = currentToolElapsedMs || 0
        const refreshed = refreshEstimate(currentTool, elapsedMs, typicalMs)
        const estimatedTotalMs = refreshed.totalMs
        const reestimated = refreshed.reestimated
        stage = {
          type: 'tool',
          label: '工具执行',
          action: currentTool.action,
          name: currentTool.name,
          elapsedMs,
          typicalMs,
          estimatedTotalMs,
          reestimated,
          estimateCount: refreshed.estimateCount,
          coarse: samples.length < 2,
          progress: Math.max(0, Math.min(1, elapsedMs / estimatedTotalMs)),
          over: reestimated,
          etaSeconds: Math.max(0, Math.round((estimatedTotalMs - elapsedMs) / 1000)),
        }
      } else {
        const active = Boolean(modelPhase && modelPhase.active)
        const chunkCount = modelPhase ? modelPhase.chunkCount || 0 : 0
        const chars = modelPhase
          ? (modelPhase.textChars || 0) + (modelPhase.reasoningChars || 0) + (modelPhase.toolCallChars || 0)
          : 0
        const elapsedMs = modelElapsedMs || 0
        const refreshed = refreshEstimate(modelPhase || {}, elapsedMs, modelTypicalMs)
        const estimatedTotalMs = refreshed.totalMs
        const reestimated = refreshed.reestimated
        stage = {
          type: 'model',
          label: active
            ? chunkCount > 0
              ? '模型输出中'
              : '模型处理中'
            : chunkCount > 0
              ? '模型输出完成'
              : '模型处理中',
          active,
          elapsedMs,
          typicalMs: modelTypicalMs,
          estimatedTotalMs,
          reestimated,
          estimateCount: refreshed.estimateCount,
          coarse: modelTypicalIsCoarse,
          progress: Math.max(0, Math.min(1, elapsedMs / estimatedTotalMs)),
          over: reestimated,
          etaSeconds: Math.max(0, Math.round((estimatedTotalMs - elapsedMs) / 1000)),
          chunkCount,
          chars,
          firstChunkMs:
            modelPhase && modelPhase.firstChunkAt && modelPhase.startedAt
              ? Math.max(0, modelPhase.firstChunkAt - modelPhase.startedAt)
              : null,
        }
      }
    }
    const model = {
      active: Boolean(modelPhase && modelPhase.active),
      elapsedMs: modelElapsedMs,
      chunkCount: modelPhase ? modelPhase.chunkCount || 0 : 0,
      chars: modelPhase
        ? (modelPhase.textChars || 0) + (modelPhase.reasoningChars || 0) + (modelPhase.toolCallChars || 0)
        : 0,
      typicalMs: modelTypicalMs,
      coarse: modelTypicalIsCoarse,
    }
    const hasIncident = Boolean(state.lastProblem || state.lastRecovery)
    let brief = null
    if (hasIncident) {
      const latestRecovery = Boolean(
        state.lastRecovery && (!state.lastProblem || state.lastRecovery.at >= state.lastProblem.at),
      )
      let next = null
      if (currentTool) {
        if ((currentTool.attempt || 1) > 1) {
          next = `重试中：正在再次执行 ${currentTool.action}（第 ${currentTool.attempt} 次）`
        } else {
          next = `${latestRecovery ? '继续' : '下一步'}：正在执行 ${currentTool.action}`
        }
      } else if (state.status === 'running') {
        next = `${latestRecovery ? '继续' : '下一步'}：${
          stage && stage.type === 'model' ? 'agent 正在处理下一步' : '等待 agent 处理'
        }`
      }
      brief = {
        problem: state.lastProblem
          ? { type: state.lastProblem.type, text: state.lastProblem.text, at: state.lastProblem.at }
          : null,
        resolved: state.lastRecovery
          ? { type: state.lastRecovery.type, text: state.lastRecovery.text, at: state.lastRecovery.at }
          : null,
        next,
      }
    }
    const estimate = this._todoEstimate(state, items)
    const percent = total > 0 ? completed / total : null
    let currentAction = '空闲'
    if (state.status === 'running') {
      if (currentTool) currentAction = currentTool.action
      else if (stage && stage.type === 'model') currentAction = stage.label + '…'
      else currentAction = '模型处理中…'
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
      stage,
      model,
      brief,
      narration: {
        required: state.narrationRequiredAt != null,
        requiredAt: state.narrationRequiredAt,
        nudgedAt: state.narrationNudgedAt,
        lastAssistantTextAt: state.lastAssistantTextAt,
      },
      turnTools: { ...state.turnTools },
      todo: {
        total,
        completed,
        inProgress,
        pending,
        percent,
        current: currentTodo
          ? {
              content: currentTodo.content,
              elapsedMs: currentTodo.elapsedMs,
              estimateSeconds: currentTodo.estimateSeconds,
              toolCount: currentTodo.toolCount,
              longRunning: currentTodo.longRunning,
            }
          : null,
        etaSeconds: estimate.etaSeconds,
        etaBasis: estimate.etaBasis,
        etaIsCoarse: estimate.etaIsCoarse,
        etaReestimated: estimate.etaReestimated,
        etaEstimateCount: estimate.etaEstimateCount,
        typicalSeconds,
        longRunning: Boolean(currentTodo && currentTodo.longRunning),
        splitThresholdSeconds: Math.max(1, Math.round(this.todoSplitThresholdMs / 1000)),
        splitToolThreshold: this.todoSplitToolThreshold,
        items,
      },
      progress: percent,
    }
  }

  hasTodoPlan(sessionId) {
    const state = this.sessions.get(sessionId)
    if (!state) return null
    return state.todos.length > 0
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
