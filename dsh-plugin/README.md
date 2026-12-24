# dsh-longstatus-monitor

LongStatus 任务监视插件（DSH host plugin，v0.7.0）。**安装并启用后自动生效**：插件监听 DSH 中**每个项目/会话**的会话事件（turn、step、工具调用、todo 计划、错误），自动生成任务进度并显示在右下角浮窗和全屏面板里——**不需要对 agent 说“用 longstatus”，也不需要调用任何特殊工具**。

> 入口是自动的：插件启用后，普通对话/任务完成过程中，进度会自己更新。
> `longstatus_*` 下载工具仍然保留，但只是可选的下载增强，不是监视器的入口。

## 自动监视能显示什么

- **当前项目/会话**：会话标题、工作目录/项目名、运行状态（进行中/空闲）、当前轮次与步骤、本轮计时
- **折叠浮窗也显示时间/进度（v0.6.1）**：进行中时浮窗常驻显示 `任务监视 · 4步 · 6:40`（有 todo 时显示 `任务监视 · 2/4 · 6:40`），不需要点开也能看到经过时间和已完成步骤；卡片和全屏面板也把“本轮用时”放在最前面。
- **todo 子任务进度**（agent 使用 `todo_write` 记录计划时）：已完成 `x/y`、当前子任务、剩余子任务、当前子任务耗时、预计剩余（按已完成子任务平均耗时估算）
- **没有 todo 计划时也强制显示 `x/y`（v0.7.0 自动估算步骤）**：
  - `x` = 本轮已处理完的工具步骤数（成功或失败都算已处理）；
  - `y` = `x + 进行中工具数`；当没有进行中的工具时，`y = x + 1`（把“整理结果/等待下一步”算作当前收尾步骤）；
  - turn 结束后自动把“整理结果（本轮结束）”计入完成，显示 `y/y`（100%）；
  - 界面明确标注 **“自动步骤（未写 todo）”** 和“估算”，并列出自动步骤列表（自动步骤名来自工具动作，失败步骤标记“失败”）；它不是 agent 写的计划，不能预测未来步骤，但 `x/y` 百分比随观察到的进度单调不下降，浮窗始终显示 `任务监视 · x/y · 用时`。
  - 自动估算没有 ETA（显示不了预计剩余）；只有真实 todo 才显示预计剩余。
- **每个项目/会话都监听**：全屏面板列出所有活跃/最近会话（项目路径、状态、进度、当前动作、todo 列表）；浮窗显示当前/最近活跃会话
- **事件时间线**：开始/结束轮次、工具调用、失败、任务计划更新等
- **正向进度反馈**：耗时 ≥10 秒的工具成功完成时会弹出绿色“已完成：…（用时 …s）”提示（v0.6.1），避免界面只出现失败/告警；长时间无结果后恢复也有绿色“已恢复”提示。
- **非下载长任务的主动提示（v0.6.0）**：对任意工具调用，检测到工具失败、长时间无结果（默认 15 秒，可用 `DSH_LONGSTATUS_TOOL_STALL_MS` 配置）或重试（失败后再次调用相同工具和参数）时，右下角弹出 toast、浮窗圆点变色（红色/琥珀色）、卡片显示告警；恢复时也会提示并进入事件时间线。检测是启发式的：普通工具没有进度流，因此“停滞”表示“长时间没有返回结果”，重试表示“同一工具+相同参数在失败后再次调用”。
- **todo 计划引导**：插件的系统提示要求 agent 对多步骤任务先调用 `todo_write` 写子任务计划，并在执行中更新状态；这样浮窗/面板才能显示 `x/y`、当前子任务和预计剩余。没有 todo 计划时仍会自动显示当前工具动作与用时。
- **可选下载任务**：agent 调用 `longstatus_start_download` 时，全屏面板还会显示下载任务（字节进度、速度、ETA、重试、停滞、SHA-256 校验）

## 可选下载工具（`longstatus_*`，v0.6.0）

`longstatus_start_download` 支持这些可选参数（不影响自动监视）：

| 参数 | 说明 |
|---|---|
| `headers` | 自定义请求头对象，例如 `{"Authorization":"Bearer ...","Referer":"https://example.com"}`。`Host`、`Content-Length`、`Range`、`If-Range` 由下载器管理，会被忽略。 |
| `cookies` | 初始 Cookie 字符串，例如 `sid=abc; theme=dark`。响应 `Set-Cookie` 会写入持久化 cookie jar（`~/.dsh/longstatus/cookies.json`），后续任务和 DSH 重启后复用；按域名/路径/过期时间匹配。 |
| `proxy` | 代理 URL：`http://`、`https://`、`socks5://`、`socks5h://`，支持 `user:pass@` 认证。`https://` 目标经 HTTP 代理时用 `CONNECT` 隧道；SOCKS5 支持域名/本地解析（`socks5h` 语义同 `socks5`，由代理解析域名）。不传或传 `auto`/`env` 时自动读取 `HTTP_PROXY`/`HTTPS_PROXY`/`ALL_PROXY`（按目标协议），并遵守 `NO_PROXY`；传 `direct` 强制直连。目前不支持 PAC 脚本和系统代理 UI 自动发现。 |
| `resume` | 默认 `true`。对同一目标文件保留 `.part` 和数据文件；下次重试或新任务使用 HTTP `Range` 从已下载字节继续（带 `If-Range` 校验 ETag/Last-Modified）。服务器不支持 Range（返回 200）时自动从 0 重下；416/不一致的 Content-Range 会清理后重试。 |

并发保护：同一 `destination`（解析后的绝对路径）已有 `running`/`pending` 任务时，新的启动请求会直接失败并返回 `destination busy: <路径> is being written by job <id>`，不会再让两个任务互相覆盖 `.part`。

Cookie 持久化说明：

- 默认文件：`~/.dsh/longstatus/cookies.json`（明文 JSON）；删除该文件即可清空所有 cookie；
- `DownloadManager` 构造时可传 `cookieStorePath` 自定义路径，或 `cookieStorePath: false` 禁用持久化（测试/隔离场景）；
- Cookie 目前只由初始 `cookies` 和下载响应 `Set-Cookie` 更新；不自动从浏览器读取。

断点续传细节：

- 下载过程中保留 `<目标>.part` 和 `<目标>.part.json`，完成后清理；
- 取消或最终失败时**保留** `.part`/`.part.json`，之后对同一 URL 和同一 `destination` 再次启动下载即可续传；
- DSH 重启后只要这两个文件还在，再次启动相同下载仍可续传；
- `resume: false` 会删除旧的 `.part`/`.part.json` 并从 0 开始；
- SHA-256 在校验阶段对完整 `.part` 文件计算，续传完成后同样校验；
- 不支持 Range 的服务器也能正常工作（会自动回退到 200 全量下载）。

## 使用

1. DSH 插件页「插件」→「添加插件」→ 输入本地目录：

   ```text
   C:\DSH\longstatus-bench\dsh-plugin
   ```

   「安装」→「立即启用」。desktop profile 由 Electron 管理，不能用 `dsh plugin --profile desktop add ...`。

2. **更新 host 代码后**：重启 DSH，或在插件页关闭再启用插件（HMR 重新加载 host 代码），然后刷新 DSH 页面加载新的 widget 脚本。启用后**无需任何按项目配置**。

3. 正常使用 DSH：让 agent 做任务即可。若任务是多步骤的，agent 按常规使用 `todo_write` 记录计划，监视器会自动显示 `x/y`、当前子任务和预计剩余。

无需启动 `live_demo.py` 或任何外部后端，也不需要专门提示 agent 调用 `longstatus_*`。

## 当前状态

- 版本 `0.7.0`：自动监听 + 非下载工具失败/停滞/重试主动提示（toast + 告警）+ 常驻计时/步骤进度 + **无 todo 时的自动 `x/y` 估算**（agent 不写 todo 也会显示 x/y 和自动步骤列表）+ 长步骤完成的正向提示 + 可选下载工具（headers / persistent cookies / HTTP(S)/SOCKS5 proxy + env auto / destination lock / Range resume）；已在本机 `desktop` profile 以本地 link 方式安装并启用。
- **已在真实 DSH 进程内验证自动模式**：通过插件页/HMR 重载并刷新页面后，没有调用任何 `longstatus_*` 工具，插件自动捕获了当前会话的标题、`C:\DSH` 工作目录、正在执行的 `ops_bash` 工具调用；在本轮 `todo_write` 后，状态接口和浮窗自动显示 `2/4`、当前子任务、当前工具动作与耗时；全屏面板在 mock + 浏览器 e2e 中验证了多项目/会话（2 个不同项目、4/4 完成与事件时间线）。
- Node 测试：`cd dsh-plugin && node --test test/*.test.mjs`（19 项）：自动监视、插件注册、下载管理；传输测试覆盖自定义 headers、初始 Cookie、重定向 `Set-Cookie`、跨任务/重启持久化 Cookie、带认证的 HTTP 代理、HTTPS `CONNECT` 代理、带认证的 SOCKS5（http 与 https 目标）、环境变量 `HTTP_PROXY` + `NO_PROXY` 自动选择、任务内断线续传、跨任务取消后续传、服务器忽略 Range 的回退、无效代理拒绝、同一 destination 并发拒绝；自动监视测试覆盖非下载工具的失败、重试、长时间无结果和恢复告警，以及无 todo 时自动步骤 x/y 的单调推进（0/1 → 1/2 → 2/3 → 3/3）。
- **真实 DSH 工具链路验证（v0.4.0）**：重载插件后工具 schema 已包含 `headers`/`cookies`/`proxy`/`resume`；实际调用 `longstatus_start_download` 传入自定义 header、Cookie、本地认证代理 URL 和 `expected_sha256`，成功下载 64 KB 并通过 SHA-256 校验。v0.5.0 新增 SOCKS5 / 持久 Cookie / 并发拒绝 / env 自动代理由上述 Node 传输测试和本地 HTTP/HTTPS/代理夹具覆盖。
- **真实 DSH 通用告警验证（v0.6.0）**：在 DSH 中执行一次 16 秒的 `ops_bash` 工具调用，插件状态/告警流自动产生 `tool/stall`（长时间无结果）并在工具返回后产生 `tool/recovered`；浏览器 e2e 同时验证了 toast、红色圆点、告警行和失败/重试提示，无页面 JS 错误。
- **真实 DSH 计时/步骤验证（v0.6.1）**：刷新 DSH 页面后，折叠浮窗实际显示 `任务监视 · 3步 · 14s`（不需要点开）；浏览器 e2e 验证无 todo 时卡片/面板显示“本轮已完成步骤”和“本轮用时”，不再显示 `子任务 0/0`，页面无 JS 错误。
- **自动 x/y 验证（v0.7.0）**：真实 DSH `/dsh-longstatus/state` 在无 todo 的会话中返回 `fallbackPlan`（一次实测 `source: auto, completed: 2, total: 3, percent: 0.667`，items 同时包含已完成和进行中工具）；浏览器 e2e 显示折叠浮窗 `任务监视 · 1/2 · 10s`、卡片 `1 / 2` 标签「自动步骤（未写 todo）」、meta「自动步骤 1/2（估算）」、面板自动步骤列表和估算说明，无页面 JS 错误。
- 浏览器 e2e（mock DSH 页面 + 真实本地服务）验证了浮窗卡片、全屏面板、todo 进度、无计划时的当前动作和完成状态，无页面 JS 错误；截图见 `preview.png`、`preview-modal.png`。

## 已知限制 / 后续

- 进度粒度为“工具步骤 + todo 子任务”；如果 agent 没有使用 todo 计划，v0.7.0 会自动生成“自动步骤”的 x/y 估算，但它是按已发生工具步骤 + 当前/收尾步骤计算的**估算**，不是 agent 的真实计划，也没有 ETA；写 todo 后才显示真实子任务和预计剩余。
- 监视的是 DSH 会话事件，不解析终端子进程内部输出；一个长时间运行的 shell 命令会显示为“正在执行：终端：… · 已用 Ns”，直到工具返回。普通工具没有进度流，所以“长时间无结果”是启发式提示，不代表工具一定卡死；重试检测只识别“失败后 agent 再次用相同工具+相同参数调用”，无法识别工具内部的自动重试；工具内部错误若未体现为 tool error/result 也不会被检测。
- 主动提示（toast）只在 DSH 页面打开且插件脚本已加载时可见；页面刷新不影响事件状态，但已弹出的 toast 不会重放；DSH 重启后告警/事件历史清空。
- 状态与事件历史保存在 host 内存：页面刷新不影响监听；**DSH 进程重启后事件历史/计时会清空**（标题与 todo 集合会尽量从会话投影恢复，但需要新事件进入进行中状态）。空事件时浮窗显示等待。
- 监视当前 profile 内的所有会话（包括子代理会话）；没有按项目/会话过滤或暂停开关。
- 可选下载工具支持简单 HTTP(S) GET、headers/cookies、HTTP(S)/SOCKS5 代理、环境变量自动代理和 Range 续传；但**不支持 PAC 脚本/系统代理界面自动发现**，SOCKS 仅支持 SOCKS5（含 user/pass 认证），不支持自定义 CA/跳过 TLS 校验；Cookie 明文保存在 `~/.dsh/longstatus/cookies.json`，不自动从浏览器读取；服务器不支持 Range 时**协议上无法真正续传**，只能从头重下；下载任务本身在内存中，DSH 重启会终止进行中的任务（之后用相同 destination 再启动可续传 `.part`）。同一 destination 的并发任务现在会被拒绝（`destination busy`），不会互相覆盖。
- 界面为中文；未在 Windows 以外平台实机验证；未发布到插件市场。

## 文件

- `lib/monitor.js`：自动会话监视（SessionMonitor / describeToolCall）
- `lib/downloads.js`：可选下载管理（DownloadJob / DownloadManager）
- `lib/tools.js`：6 个 `longstatus_*` 下载工具
- `lib/index.js`：插件入口：路由、工具/系统提示词注册、监听器、widget 注入
- `lib/widget.js`：原生 JS 浮窗 + 全屏面板（无构建步骤）
- `test/monitor.test.mjs`：自动监视单元测试
- `test/downloads.test.mjs`、`test/plugin.test.mjs`：下载与插件集成测试

## 开发测试

```bash
cd dsh-plugin
node --test test/*.test.mjs
```
