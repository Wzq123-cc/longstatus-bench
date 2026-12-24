// Agent-facing tools for LongStatus downloads.
import { USER_RELEVANT_EVENTS } from './downloads.js'

const TEXT_OUTPUT = {
  schema: {
    type: 'object',
    additionalProperties: true,
    properties: {
      text: { type: 'string' },
      data: { type: 'object', additionalProperties: true },
    },
    required: ['text'],
  },
  render: (_args, value) => [{ type: 'text', text: String(value?.text ?? '') }],
}

const MB = 1024 * 1024

function fmtBytes(bytes) {
  const n = Number(bytes || 0)
  if (n >= MB) return `${(n / MB).toFixed(2)} MB`
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${n} B`
}

function jobLine(job) {
  const percent = job.progress == null ? '进度未知' : `${(job.progress * 100).toFixed(1)}%`
  const parts = [`${job.filename} [${job.id}] ${job.status.label} ${percent}`]
  if (job.totalBytes > 0) parts.push(`${fmtBytes(job.bytesReceived)}/${fmtBytes(job.totalBytes)}`)
  if (job.speedBps > 0) parts.push(job.speedText)
  if (job.etaText && job.etaText !== '—') parts.push(`预计剩余 ${job.etaText}`)
  parts.push(job.attemptText)
  if (job.error) parts.push(`错误: ${job.error}`)
  return parts.join(' · ')
}

function eventLine(ev) {
  const attempt = ev.attempt != null ? ` attempt ${ev.attempt}` : ''
  return `- [${ev.type}${attempt}] ${ev.detail || ''}`.trim()
}

function summarize(snapshot) {
  const s = snapshot.summary
  const parts = [
    `已完成 ${s.finished}/${s.total} 个下载任务`,
    `进行中 ${s.running}`,
    `失败 ${s.failed}`,
  ]
  if (s.canceled) parts.push(`已取消 ${s.canceled}`)
  if (s.stalled) parts.push(`停滞 ${s.stalled}`)
  if (s.percent != null) parts.push(`总字节进度 ${(s.percent * 100).toFixed(1)}%`)
  if (s.etaSeconds != null) parts.push(`总预计剩余 ${s.etaSeconds}s`)
  parts.push(`异常事件 ${s.faultCount}`)
  return parts.join('；')
}

function compactJob(job) {
  const { events, ...rest } = job
  return rest
}

function newEventsOf(job) {
  return (job.newEvents || []).map((ev) => ({ ...ev, jobId: job.id, jobName: job.filename }))
}

function eventSection(events) {
  if (!events.length) return ''
  const lines = events.slice(-30).map((ev) => `${eventLine(ev)} (${ev.jobName})`)
  return `\n新事件：\n${lines.join('\n')}`
}

function faultHint(needsUserUpdate) {
  return needsUserUpdate
    ? '\n注意：新事件包含用户关心的故障/重试/停滞/失败；请主动向用户说明（不要等用户问）。'
    : ''
}

export function createTools(manager) {
  return [
    {
      name: 'longstatus_start_download',
      description:
        '启动一个真实的 HTTP/HTTPS 后台下载任务，返回 job_id。下载器自动处理重试、停滞检测和可选的 SHA-256 校验，' +
        '支持自定义 headers、持久化 cookies、HTTP/HTTPS/SOCKS5 代理（可用环境变量自动选择），以及 HTTP Range 断点续传（.part 文件保留）。' +
        '只要任务涉及下载文件，就优先用本工具而不是 shell curl/wget，这样用户能在右下角「任务监视」看到实时进度。' +
        '启动后不要死循环轮询，用 longstatus_wait_download / longstatus_wait_any 等待进度或事件。',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: '要下载的 http/https URL' },
          destination: { type: 'string', description: '保存路径（默认 ~/.dsh/longstatus/downloads/<文件名>）' },
          headers: {
            type: 'object',
            additionalProperties: { type: 'string' },
            description: '可选：自定义请求头，如 {"Authorization":"Bearer ...","Referer":"..."}；Host/Content-Length/Range/If-Range 由下载器管理',
          },
          cookies: {
            type: 'string',
            description: '可选：初始 Cookie，如 "sid=abc; theme=dark"；响应 Set-Cookie 会持久化到 ~/.dsh/longstatus/cookies.json，跨任务/DSH 重启复用',
          },
          proxy: {
            type: 'string',
            description: '可选：代理 URL（http://、https://、socks5://、socks5h://，支持 user:pass@ 认证）；不传或传 auto/env 时自动读取 HTTP(S)_PROXY/ALL_PROXY 与 NO_PROXY；传 direct 可强制直连',
          },
          resume: { type: 'boolean', description: '可选：默认 true；对同一目标文件保留 .part 并用 HTTP Range 断点续传' },
          expected_sha256: { type: 'string', description: '可选：期望的 SHA-256，下载完成后校验' },
          max_attempts: { type: 'number', description: '最大尝试次数，默认 3' },
          retry_backoff_s: { type: 'number', description: '重试等待秒数，默认 1' },
          stall_threshold_s: { type: 'number', description: '多久没有新数据算停滞，默认 10 秒' },
          request_timeout_s: { type: 'number', description: '请求无数据超时秒数，默认 60 秒' },
        },
        required: ['url'],
      },
      output: TEXT_OUTPUT,
      execute: async (args = {}) => {
        try {
          const job = manager.startDownload({
            url: args.url,
            destination: args.destination,
            expectedSha256: args.expected_sha256,
            maxAttempts: args.max_attempts,
            retryBackoffMs: args.retry_backoff_s != null ? Number(args.retry_backoff_s) * 1000 : undefined,
            stallThresholdMs: args.stall_threshold_s != null ? Number(args.stall_threshold_s) * 1000 : undefined,
            requestTimeoutMs: args.request_timeout_s != null ? Number(args.request_timeout_s) * 1000 : undefined,
            headers: args.headers,
            cookies: args.cookies,
            proxy: args.proxy,
            resume: args.resume,
          })
          const jobSnap = job.snapshot()
          return {
            text: [
              `已启动下载任务 ${job.id}：${job.filename}`,
              `保存到：${job.destination}`,
              jobLine(jobSnap),
              '用 longstatus_wait_download / longstatus_wait_any / longstatus_check_all 监控进度；用户可在 DSH 右下角「任务监视」查看。',
            ].join('\n'),
            data: { job: compactJob(jobSnap) },
          }
        } catch (err) {
          return { text: `启动下载失败：${(err && err.message) || err}`, data: { error: String((err && err.message) || err) } }
        }
      },
    },
    {
      name: 'longstatus_check_download',
      description:
        '查看某个下载任务的最新状态，并返回上次汇报后新产生的事件（HTTP 错误、重试、停滞、恢复、校验失败、完成/失败）。' +
        '如果 needsUserUpdate 为真，请主动向用户汇报。',
      parameters: {
        type: 'object',
        properties: { job_id: { type: 'string', description: 'longstatus_start_download 返回的 job_id' } },
        required: ['job_id'],
      },
      output: TEXT_OUTPUT,
      execute: async (args = {}) => {
        try {
          const job = manager.checkDownload(args.job_id)
          return {
            text: [
              jobLine(job),
              eventSection(newEventsOf(job)),
              faultHint(job.needsUserUpdate),
            ].join('').trim(),
            data: {
              job: compactJob(job),
              newEvents: job.newEvents || [],
              needsUserUpdate: Boolean(job.needsUserUpdate),
            },
          }
        } catch (err) {
          return { text: `查询下载任务失败：${(err && err.message) || err}`, data: { error: String((err && err.message) || err) } }
        }
      },
    },
    {
      name: 'longstatus_wait_download',
      description:
        '等待某个下载任务出现新事件（HTTP 错误/重试/停滞/恢复/完成/失败）或结束，最多等 seconds 秒（默认 10，最大 60）。' +
        '返回新事件和最新进度；needsUserUpdate 为真时请主动向用户汇报。也适用于等待长时间下载后的下一段进度。',
      parameters: {
        type: 'object',
        properties: {
          job_id: { type: 'string', description: 'job_id' },
          seconds: { type: 'number', description: '最多等待秒数，默认 10' },
        },
        required: ['job_id'],
      },
      output: TEXT_OUTPUT,
      execute: async (args = {}) => {
        try {
          const job = await manager.waitDownload(args.job_id, args.seconds)
          return {
            text: [
              jobLine(job),
              eventSection(newEventsOf(job)),
              faultHint(job.needsUserUpdate),
            ].join('').trim(),
            data: {
              job: compactJob(job),
              newEvents: job.newEvents || [],
              needsUserUpdate: Boolean(job.needsUserUpdate),
            },
          }
        } catch (err) {
          return { text: `等待下载任务失败：${(err && err.message) || err}`, data: { error: String((err && err.message) || err) } }
        }
      },
    },
    {
      name: 'longstatus_check_all',
      description:
        '查看所有下载任务的全局进度（完成几个、剩余几个、当前任务、总字节进度、预计剩余），并返回自上次汇报后的新事件。' +
        'needsUserUpdate 为真时请主动向用户汇报。',
      parameters: { type: 'object', properties: {}, required: [] },
      output: TEXT_OUTPUT,
      execute: async () => {
        try {
          const result = manager.checkAll()
          const state = manager.publicState()
          const newEvents = result.jobs.flatMap(newEventsOf)
          const lines = [
            `全局进度：${summarize(state)}`,
            `当前任务：${state.jobs.find((job) => job.id === state.summary.currentJobId) ? jobLine(state.jobs.find((job) => job.id === state.summary.currentJobId)) : '无进行中的任务'}`,
            '任务列表：',
            ...state.jobs.map((job) => `- ${jobLine(job)}`),
          ]
          if (newEvents.length) lines.push('', '新事件：', ...newEvents.slice(-30).map((ev) => `${eventLine(ev)} (${ev.jobName})`))
          if (result.needsUserUpdate) lines.push('', '注意：有新故障/重试/停滞/失败，请主动向用户说明。')
          return {
            text: lines.join('\n'),
            data: {
              summary: state.summary,
              jobs: state.jobs.map(compactJob),
              newEvents,
              needsUserUpdate: Boolean(result.needsUserUpdate),
            },
          }
        } catch (err) {
          return { text: `查询全局进度失败：${(err && err.message) || err}`, data: { error: String((err && err.message) || err) } }
        }
      },
    },
    {
      name: 'longstatus_wait_any',
      description:
        '等待任意下载任务出现新事件（错误/重试/停滞/恢复/完成/失败）或结束，最多等 seconds 秒（默认 10，最大 60），然后返回全局进度和新事件。' +
        '如果当前没有进行中的任务会立即返回。needsUserUpdate 为真时请主动向用户汇报。',
      parameters: {
        type: 'object',
        properties: { seconds: { type: 'number', description: '最多等待秒数，默认 10' } },
        required: [],
      },
      output: TEXT_OUTPUT,
      execute: async (args = {}) => {
        try {
          const result = await manager.waitAny(args.seconds)
          const state = manager.publicState()
          const newEvents = result.jobs.flatMap(newEventsOf)
          const lines = [
            `全局进度：${summarize(state)}`,
            `当前任务：${state.jobs.find((job) => job.id === state.summary.currentJobId) ? jobLine(state.jobs.find((job) => job.id === state.summary.currentJobId)) : '无进行中的任务'}`,
            '任务列表：',
            ...state.jobs.map((job) => `- ${jobLine(job)}`),
          ]
          if (newEvents.length) lines.push('', '新事件：', ...newEvents.slice(-30).map((ev) => `${eventLine(ev)} (${ev.jobName})`))
          if (result.needsUserUpdate) lines.push('', '注意：有新故障/重试/停滞/失败，请主动向用户说明。')
          return {
            text: lines.join('\n'),
            data: {
              summary: state.summary,
              jobs: state.jobs.map(compactJob),
              newEvents,
              needsUserUpdate: Boolean(result.needsUserUpdate),
            },
          }
        } catch (err) {
          return { text: `等待下载失败：${(err && err.message) || err}`, data: { error: String((err && err.message) || err) } }
        }
      },
    },
    {
      name: 'longstatus_cancel_download',
      description: '取消一个进行中的下载任务。',
      parameters: {
        type: 'object',
        properties: { job_id: { type: 'string', description: '要取消的 job_id' } },
        required: ['job_id'],
      },
      output: TEXT_OUTPUT,
      execute: async (args = {}) => {
        try {
          const job = manager.cancelDownload(args.job_id).snapshot()
          return {
            text: `已请求取消 ${job.filename} [${job.id}]；当前状态：${job.status.label}`,
            data: { job: compactJob(job) },
          }
        } catch (err) {
          return { text: `取消下载失败：${(err && err.message) || err}`, data: { error: String((err && err.message) || err) } }
        }
      },
    },
  ]
}

export { jobLine, summarize }
