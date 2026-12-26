import { readFileSync } from 'node:fs'
import { DownloadManager } from './downloads.js'
import { createTools } from './tools.js'
import { SessionMonitor } from './monitor.js'
import { SettingsStore } from './settings.js'

const name = 'longstatus-monitor'
const inject = ['webServer', 'tools', 'systemPrompt', 'sessions']

const WIDGET_JS = readFileSync(new URL('./widget.js', import.meta.url), 'utf8')
const WIDGET_PATH = '/dsh-longstatus/widget.js'
const STATE_PATH = '/dsh-longstatus/state'
const SETTINGS_PATH = '/dsh-longstatus/settings'

const SYSTEM_PROMPT = `LongStatus 任务监视：
- 插件会自动监听所有 DSH 会话的 turn/step/tool/todo 事件，右下角「任务监视」无需任何额外工具调用就会显示当前项目/会话的进度（有 todo 计划时显示真实已完成子任务数；没有 todo 时只显示已用时间和当前动作，不显示 x/y 或“已完成步骤”）。
- **强制计划规则**：收到新的用户请求后，先判断是否需要多个步骤或多次工具调用；如果是，**你的第一个动作必须是调用 todo_write**，写下合理、具体的子任务计划（通常 3–7 项，每项是可执行的简短描述），然后按计划执行，并在开始/完成每个子任务时及时更新 todo_write 的状态（进行中/已完成/等待中）。禁止先执行其他工具再补计划；不要只做不写计划。这样监视器才能显示真实的“已完成 x/y”、当前子任务、子任务列表和预计剩余。
- **计划粒度与长任务自拆**：每个子任务要小到能快速完成（通常 1–2 个工具调用或约 30–90 秒内），不要把主要工作量都堆在第一个子任务里。执行中发现当前 in_progress 子任务已运行约 90 秒、或已执行 3 个工具调用仍未完成时，必须立即调用 todo_write 把它重拆成 2–4 个更小的子任务（保留原任务名作为前缀，例如“实现 X：读取代码 / 修改 / 测试”），再继续执行；不要把长时间工作吞在一个 x/y 项里。开启“强制先写 todo 计划”时，超长且未拆分的子任务会在下一次非 todo_write 工具调用前被拦截并要求重拆。
- **长任务进展播报**：执行预计较长、可能失败或需要重试的步骤时，只要你有机会输出文字，就用 1–3 句向用户说明：①正在做什么（任务与动作）；②目前进展或遇到的问题；③接下来准备用什么方法以及为什么。工具失败或长时间无结果后不要静默重试：先说明现象、已经完成的检查、下一步具体方法；重试成功后要明确说明“已通过 X 重试成功，用时/结果…，接下来继续 Y”；不要等到最后才一次性总结。
- 不要在单个工具调用里串联多个长步骤（安装 + 构建 + 测试等）；尽量拆成可检查的短命令/小步骤，每完成一步就更新 todo 并给用户一句进展。无法可靠估计剩余时间时不要编造分钟数，说明下一个检查点即可。开启“强制先写 todo 计划”时，长任务/失败/重试后若还没有先用文字说明，下一次工具调用会被拦截一次并要求先播报。
- 给用户的汇报（中途和最终）不要只报错误，必须按进度结构同时说明：
  1. 已完成：已经完成了哪些子任务/步骤（列出具体项目）；
  2. 进行中/下一步：当前正在做什么、接下来做什么；
  3. 问题与处理：遇到的错误、重试、停滞、是否恢复；
  4. 结论/未完成项：结果或还需继续的工作。
  即使任务失败或工具报错，也要先告诉用户已经完成了什么、卡在哪里、下一步怎么办；不要只贴错误而忽略已完成进展，也不要只报成功而隐藏失败。
- 不要专门为了刷新监视器而调用 longstatus_* 工具；正常完成用户任务即可。
- 非下载的长任务（bash、构建、安装、训练等）如果失败、长时间没有结果/卡住，或需要重试，也要主动向用户说明现状；插件会自动显示提示，但 agent 仍应在合适时机主动汇报。
- 只要任务涉及下载文件（数据集、模型、压缩包、日志等），优先调用 longstatus_start_download 启动后台下载（可并行启动多个），不要用 shell 的 curl/wget 长时间阻塞。
- 下载时用 longstatus_check_all / longstatus_check_download 查看进度；用 longstatus_wait_download / longstatus_wait_any 等待新事件或完成，避免紧凑轮询。
- 如果下载工具返回的 newEvents 包含 http_error、retry、stall、disconnect、checksum_mismatch、final_failure，或 needsUserUpdate 为 true，必须主动向用户说明（发生了什么、当前进度、预计剩余），不要等用户询问。
- 下载完成后向用户报告文件路径、大小与校验结果；下载过程中若用户询问进度，先调用 longstatus_check_all 再回答，不要凭空猜测。`

function sendJson(res, code, obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8')
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(body.length),
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
  })
  res.end(body)
}

function apply(ctx) {
  const manager = new DownloadManager()
  const settings = new SettingsStore()
  const configuredStallMs = Number(process.env.DSH_LONGSTATUS_TOOL_STALL_MS)
  const configuredSplitMs = Number(process.env.DSH_LONGSTATUS_TODO_SPLIT_MS)
  const configuredSplitTools = Number(process.env.DSH_LONGSTATUS_TODO_SPLIT_TOOLS)
  const configuredTodoEstimateMs = Number(process.env.DSH_LONGSTATUS_TODO_ESTIMATE_MS)
  const configuredModelEstimateMs = Number(process.env.DSH_LONGSTATUS_MODEL_ESTIMATE_MS)
  const configuredNarrationMs = Number(process.env.DSH_LONGSTATUS_NARRATION_MS)
  const monitor = new SessionMonitor({
    toolStallThresholdMs: Number.isFinite(configuredStallMs) && configuredStallMs > 0 ? configuredStallMs : 15000,
    todoSplitThresholdMs:
      Number.isFinite(configuredSplitMs) && configuredSplitMs > 0 ? configuredSplitMs : undefined,
    todoSplitToolThreshold:
      Number.isFinite(configuredSplitTools) && configuredSplitTools > 0 ? configuredSplitTools : undefined,
    defaultTodoEstimateMs:
      Number.isFinite(configuredTodoEstimateMs) && configuredTodoEstimateMs > 0
        ? configuredTodoEstimateMs
        : undefined,
    defaultModelEstimateMs:
      Number.isFinite(configuredModelEstimateMs) && configuredModelEstimateMs > 0
        ? configuredModelEstimateMs
        : undefined,
    narrationThresholdMs:
      Number.isFinite(configuredNarrationMs) && configuredNarrationMs > 0 ? configuredNarrationMs : undefined,
  })
  const disposers = []

  try {
    const disposeMonitor = monitor.attach(ctx)
    if (typeof disposeMonitor === 'function') disposers.push(disposeMonitor)
  } catch (err) {
    console.error('[longstatus-monitor] session monitor attach failed:', err)
  }

  disposers.push(
    ctx.webServer.register({
      kind: 'exact',
      path: WIDGET_PATH,
      handler: (req, res) => {
        res.writeHead(200, {
          'Content-Type': 'application/javascript; charset=utf-8',
          'Cache-Control': 'no-store',
        })
        res.end(WIDGET_JS)
      },
    }),
  )

  disposers.push(
    ctx.webServer.register({
      kind: 'exact',
      path: STATE_PATH,
      handler: (req, res) => {
        try {
          const state = monitor.publicState()
          state.downloads = manager.publicState()
          state.settings = settings.get()
          sendJson(res, 200, state)
        } catch (err) {
          sendJson(res, 500, { error: 'state unavailable', detail: String((err && err.message) || err) })
        }
      },
    }),
  )

  disposers.push(
    ctx.webServer.register({
      kind: 'exact',
      path: SETTINGS_PATH,
      handler: (req, res) => {
        if (req.method === 'GET') {
          sendJson(res, 200, settings.get())
          return
        }
        if (req.method !== 'POST') {
          sendJson(res, 405, { error: 'method not allowed' })
          return
        }
        let body = ''
        req.on('data', (chunk) => {
          body += chunk
          if (body.length > 16384) body = ''
        })
        req.on('end', () => {
          if (!body) {
            sendJson(res, 400, { error: 'invalid settings body' })
            return
          }
          try {
            const parsed = JSON.parse(body)
            sendJson(res, 200, settings.update(parsed))
          } catch (err) {
            sendJson(res, 400, { error: 'invalid settings', detail: String((err && err.message) || err) })
          }
        })
        req.on('error', () => {
          try {
            sendJson(res, 400, { error: 'settings read failed' })
          } catch {}
        })
      },
    }),
  )

  if (ctx.tools && typeof ctx.tools.guard === 'function') {
    try {
      const agents = typeof ctx.get === 'function' ? ctx.get('agents') : null
      const isRootAgent = (agent) => {
        if (!agents || typeof agents.roots !== 'function' || !agent) return true
        try {
          const roots = agents.roots()
          if (Array.isArray(roots) && roots.length > 0) {
            return roots.some(
              (root) => root === agent || (root && agent.id && root.id && root.id === agent.id),
            )
          }
        } catch {}
        return true
      }
      const disposer = ctx.tools.guard((exec) => {
        if (!settings.get().requireTodoBeforeTools) return undefined
        if (!exec || !exec.agent) return undefined
        if (exec.name === 'todo_write') return undefined
        if (!isRootAgent(exec.agent)) return undefined
        const sessionId = exec.agent.session && exec.agent.session.id
        if (!sessionId) return undefined
        const hasPlan = monitor.hasTodoPlan(sessionId)
        if (hasPlan === false) {
          return '强制先写 todo 计划已开启：请先调用 todo_write 写下 3–7 项具体计划，再重新调用刚才的工具。'
        }
        const split = monitor.todoSplitAdvice(sessionId)
        if (split) {
          const elapsed = Math.max(1, Math.round(split.elapsedMs / 1000))
          const name = String(split.content || '').slice(0, 60)
          return `长任务自动拆分：当前子任务「${name}」已运行 ${elapsed}s、已使用 ${split.toolCount} 个工具调用，超过建议粒度。请先调用 todo_write 把它拆成 2–4 个更小的子任务，再重试刚才的工具；若确实不能拆分，可先关闭“强制先写 todo 计划”开关。`
        }
        if (monitor.requestNarration(sessionId)) {
          return '长任务进展播报：刚刚有步骤运行较久，或出现失败/重试。请先在回复中用文字向用户说明：正在做什么、遇到了什么问题、接下来准备用什么方法继续；如果已恢复，请说明通过什么方式成功、接下来继续什么。说明后再继续调用工具。'
        }
        return undefined
      })
      if (typeof disposer === 'function') disposers.push(disposer)
    } catch (err) {
      console.error('[longstatus-monitor] todo plan guard registration failed:', err)
    }
  }

  if (ctx.tools && typeof ctx.tools.register === 'function') {
    for (const tool of createTools(manager)) {
      try {
        const disposer = ctx.tools.register(tool)
        if (typeof disposer === 'function') disposers.push(disposer)
      } catch (err) {
        console.error(`[longstatus-monitor] tool registration failed (${tool.name}):`, err)
      }
    }
  }

  if (ctx.systemPrompt && typeof ctx.systemPrompt.section === 'function') {
    try {
      const disposer = ctx.systemPrompt.section({
        name: 'longstatus-monitor',
        order: 10,
        text: () =>
          `${SYSTEM_PROMPT}\n- 当前“强制先写 todo”开关：${
            settings.get().requireTodoBeforeTools
              ? '已开启——未写 todo 计划时拒绝其他工具；当前子任务超长未拆分，或长任务/失败/重试后未先用文字向用户说明时，也会拒绝下一次工具调用并要求先处理'
              : '已关闭——只是提示，不会拦截工具调用、强制重拆或强制播报'
          }。`,
      })
      if (typeof disposer === 'function') disposers.push(disposer)
    } catch (err) {
      console.error('[longstatus-monitor] system prompt registration failed:', err)
    }
  }

  if (typeof ctx.webServer.tapIndex === 'function') {
    disposers.push(
      ctx.webServer.tapIndex((html) => {
        if (html.indexOf(WIDGET_PATH) !== -1) return html
        const tag = `<script defer src="${WIDGET_PATH}"></script>`
        if (html.indexOf('</body>') !== -1) return html.replace('</body>', tag + '</body>')
        return html + tag
      }),
    )
  }

  if (typeof ctx.on === 'function') {
    disposers.push(
      ctx.on('webserver/index-inject', (table) => {
        table.push({
          kind: 'script',
          placement: 'head',
          text: `(function(){if(window.__dshLongStatusWidget)return;var s=document.createElement('script');s.defer=true;s.src='${WIDGET_PATH}';document.head.appendChild(s)})();`,
        })
      }),
    )
  }

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => {
      for (const dispose of disposers) {
        try {
          if (typeof dispose === 'function') dispose()
        } catch (err) {}
      }
      manager.dispose()
    })
  }
}

export { name, inject, apply }
