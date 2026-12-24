import { readFileSync } from 'node:fs'
import { DownloadManager } from './downloads.js'
import { createTools } from './tools.js'
import { SessionMonitor } from './monitor.js'

const name = 'longstatus-monitor'
const inject = ['webServer', 'tools', 'systemPrompt', 'sessions']

const WIDGET_JS = readFileSync(new URL('./widget.js', import.meta.url), 'utf8')
const WIDGET_PATH = '/dsh-longstatus/widget.js'
const STATE_PATH = '/dsh-longstatus/state'

const SYSTEM_PROMPT = `LongStatus 任务监视：
- 插件会自动监听所有 DSH 会话的 turn/step/tool/todo 事件，右下角「任务监视」无需任何额外工具调用就会显示当前项目/会话的进度（有 todo 计划时显示已完成子任务数，没有计划时显示当前工具动作）。
- 对需要多个步骤或多次工具调用的任务，开始前先用 todo_write 写下子任务计划，并在执行过程中及时更新每个子任务的状态（进行中/已完成/等待中）。这样监视器才能显示“已完成 x/y”、当前子任务和预计剩余，而不是只显示当前动作。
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
  const configuredStallMs = Number(process.env.DSH_LONGSTATUS_TOOL_STALL_MS)
  const monitor = new SessionMonitor({
    toolStallThresholdMs: Number.isFinite(configuredStallMs) && configuredStallMs > 0 ? configuredStallMs : 15000,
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
          sendJson(res, 200, state)
        } catch (err) {
          sendJson(res, 500, { error: 'state unavailable', detail: String((err && err.message) || err) })
        }
      },
    }),
  )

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
        order: 60,
        text: () => SYSTEM_PROMPT,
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
