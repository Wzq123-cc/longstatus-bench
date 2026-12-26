# dsh-longstatus-monitor

**让 DSH 的长任务不再“沉默”：安装即自动显示真实进度、当前工具与失败/停滞告警。**

`dsh-longstatus-monitor` 是 DeepSeek Harness（DSH）的 host 插件。启用后自动监听每个项目/会话的会话事件（turn、step、工具调用、todo 计划、错误），把状态显示在右下角浮窗和全屏面板里。**不需要改任务脚本，不需要让 agent 调用 `longstatus_*`，也不需要特殊提示词。**

- **真实进度**：只有 agent 用 `todo_write` 写下计划后才显示 `x/y`、当前子任务和 ETA；没有计划时显示 `—`、本轮计时和当前工具动作，不编造进度。
- **模型处理期间也有反馈**：监听 DSH 的助手流，显示模型已用时间、已收到字符/片段数（仅计数，不保存内容）和阶段粗估；独立的阶段条表示“当前阶段时间进度（粗估）”，不是完成百分比。没有可测量进度时不再显示无意义的来回动画条。
- **长任务自拆**：当前子任务运行约 90 秒或已经过 3 个工具调用仍未完成时，浮窗/面板会提示；开启「强制 todo 计划」后，下一次非 `todo_write` 工具调用会被拒绝，直到 agent 把该子任务重拆成 2–4 个更小步骤。
- **小任务也有时间**：每个进行中/待办子任务显示粗估时间，完成项显示实际用时；整体 ETA 用中位数估算，首个明显偏长的准备任务在后续快任务出现后会被视为异常值剔除；数据不足时明确标注“粗估”。
- **异常主动告知**：任意工具的失败、长时间无结果、失败后重试都会弹 toast、变色并进入事件时间线；长时间步骤完成也有绿色提示。
- **可选强制 todo 开关**：开启后根会话未写 todo 前不能调用其他工具，超长且未拆的子任务也会要求先重拆；默认关闭并持久化。
- **可选下载增强**：`longstatus_*` 提供字节进度、断点续传、代理与 cookie；不启用也不影响自动监视。

## 安装（30 秒）

1. 打开 DSH 的「插件」→「添加插件」。
2. 输入包名，安装并启用：

   ```text
   dsh-longstatus-monitor
   ```

3. 刷新 DSH 页面。右下角出现「任务监视」浮窗；执行任意多步骤任务即可看到真实 todo 进度、当前工具和告警。

本地源码安装 / 更新见文末「本地源码安装」。以下两张图来自真实运行中的 DSH 桌面端（Windows，`0.9.0`，2026-12-24 采集），不是 mock / 离线 Demo；左侧栏私人会话列表与余额已模糊。

![DSH 桌面端完整窗口中的 LongStatus 浮窗：真实 todo 1/4、当前子任务与正在执行的工具](https://raw.githubusercontent.com/Wzq123-cc/longstatus-bench/main/dsh-plugin/screenshots/longstatus-widget.png)

![LongStatus 全项目任务监控：会话、todo 列表与事件时间线](https://raw.githubusercontent.com/Wzq123-cc/longstatus-bench/main/dsh-plugin/screenshots/longstatus-panel.png)

## 自动监视能显示什么

- **当前项目/会话**：会话标题、工作目录/项目名、运行状态（进行中/空闲）、当前轮次与步骤、本轮计时
- **模型处理 / 工具阶段**：实时显示当前阶段（模型处理中 / 模型输出中 / 模型输出完成 / 工具执行）已用时间；模型阶段显示已收到多少字和多少流式片段（只计数，不保存内容）以及阶段粗估剩余；卡片和面板有独立的“当前阶段时间条”，按已用/粗估填充并明确标注“粗估”，不冒充完成百分比。没有 todo 计划时不再显示来回滚动的 indeterminate 进度条。
- **折叠浮窗常驻计时**：有真实 todo 时浮窗显示 `任务监视 · 2/4 · 6:40`；没有 todo 计划时只显示 `任务监视 · 6:40`（本轮用时，不显示任何假的 x/y 或“已完成步骤”）。
- **todo 子任务进度**（agent 使用 `todo_write` 记录计划时）：已完成 `x/y`、当前子任务、剩余子任务；每个进行中/待办小任务显示粗估时间，完成项显示实际用时。预计剩余优先用已完成子任务的中位数（首个明显偏长、后续明显变快的准备任务会被视为异常值剔除），其次用已完成工具耗时的中位数，最后退到 30s/项的粗估并明确标注“粗估”。
- **没有 todo 计划时不编造 x/y**：大数字显示 `—` / `暂无 todo 计划`，只保留本轮用时、当前正在执行的工具动作及其已用时间；不显示“本轮已完成步骤”，不把工具调用数冒充任务进度。面板会提示“agent 还没有用 todo_write 写下计划，因此不显示 x/y 或 ETA”。
- **每个项目/会话都监听**：全屏面板列出所有活跃/最近会话（项目路径、状态、进度、当前动作、todo 列表）；浮窗显示当前/最近活跃会话
- **事件时间线**：开始/结束轮次、工具调用、失败、任务计划更新等
- **正向进度反馈**：耗时 ≥10 秒的工具成功完成时会弹出绿色“已完成：…（用时 …s）”提示（v0.6.1），避免界面只出现失败/告警；长时间无结果后恢复也有绿色“已恢复”提示。
- **非下载长任务的主动提示（v0.6.0）**：对任意工具调用，检测到工具失败、长时间无结果（默认 15 秒，可用 `DSH_LONGSTATUS_TOOL_STALL_MS` 配置）或重试（失败后再次调用相同工具和参数）时，右下角弹出 toast、浮窗圆点变色（红色/琥珀色）、卡片显示告警；恢复时也会提示并进入事件时间线。检测是启发式的：普通工具没有进度流，因此“停滞”表示“长时间没有返回结果”，重试表示“同一工具+相同参数在失败后再次调用”。
- **强制 todo 计划引导（系统提示）**：插件的系统提示要求 agent 在收到新的多步骤请求时，**第一个动作必须是调用 `todo_write`** 写下合理、具体的计划（3–7 项），并在执行中更新状态；同时要求每个子任务足够小（通常 1–2 个工具调用或 30–90 秒），当前子任务超过约 90 秒或 3 个工具调用仍未完成时必须立即用 `todo_write` 重拆成 2–4 个更小步骤。同时要求 agent 的汇报按“已完成 / 进行中 · 下一步 / 问题与处理 / 结论或未完成项”组织，错误也要连同已完成项目一起说明，不能只报错。没有 todo 计划时仍会自动显示当前工具动作与用时，但不编造 x/y。
- **可选硬开关：“强制先写 todo 计划”（v0.9.0）**：
  - **默认关闭**；在浮窗卡片和全屏面板右上角都有 `强制 todo 计划（未写/超长时拦截）：开/关` 开关（全屏面板为 `强制 todo：开/关`），点击即切换，**持久化**到 `~/.dsh/longstatus/settings.json`（可用 `DSH_LONGSTATUS_SETTINGS_PATH` 覆盖路径）。
  - **开启后**：对根会话（top-level agent）的工具调用做门禁——当前会话没有 `todo_write` 计划时，除 `todo_write` 外的工具调用会被 `ctx.tools.guard` 拒绝，模型收到错误提示后应先写 todo 再重试工具；已有 todo 计划一般放行，但若当前子任务已超长且未拆分，也会拒绝下一次非 `todo_write` 工具调用并要求先拆分（见下条）。复杂任务可以打开，简单问题可以关闭。
  - 门禁只作用于插件观察到的根会话；子代理会话（通过 `agents.roots()` 非 root 判定）不拦截。若 `ctx.agents` 不可用则保守地按根会话执行。
  - 关掉开关后立即恢复原行为（仅系统提示，不拦截工具）；已有 todo 计划不受影响。
- **长任务提示与自动重拆（v0.10.0）**：当前 `in_progress` 子任务运行 ≥90 秒（`DSH_LONGSTATUS_TODO_SPLIT_MS` 可调）或已有 ≥3 个非 `todo_write` 工具调用（`DSH_LONGSTATUS_TODO_SPLIT_TOOLS` 可调）时，浮窗/面板显示“长任务进行中”提示。若“强制 todo 计划”已开启，下一次非 `todo_write` 工具调用会被 `guard` 拒绝，并要求 agent 先用 `todo_write` 把该子任务重拆成 2–4 个更小步骤（保留原任务名前缀）；重拆后提示自动消失。阈值是启发式提醒，不是对真实剩余时间的预测。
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

## 本地源码安装 / 更新

1. 获取仓库：`git clone https://github.com/Wzq123-cc/longstatus-bench.git`（或从 GitHub 下载 ZIP 并解压）。
2. DSH「插件」→「添加插件」→ 输入本地目录（把路径换成实际下载位置）：

   ```text
   <你的下载位置>\longstatus-bench\dsh-plugin
   ```

   例如 Windows 下可能是 `C:\tools\longstatus-bench\dsh-plugin`，本机开发时是 `C:\DSH\longstatus-bench\dsh-plugin`。然后「安装」→「立即启用」。desktop profile 由 Electron 管理，不能用 `dsh plugin --profile desktop add ...`。
3. **更新 host 代码后**：重启 DSH，或在插件页关闭再启用插件，然后刷新 DSH 页面加载新的 widget 脚本。启用后无需任何按项目配置。
4. 正常使用 DSH 即可：多步骤任务会让 agent 按常规调用 `todo_write`，监视器自动显示真实进度；无需启动 `live_demo.py` 或任何外部后端。

## 当前状态

- **发布与版本**：`dsh-longstatus-monitor@0.9.0` 已在 npm 上线，可在 DSH「插件」→「添加插件」输入包名安装。`0.9.1` 为展示优化（描述、关键词、README 首屏、绝对图片地址）；`0.10.0` 新增长任务提示/强制重拆、模型处理/流式输出阶段反馈、每个小任务的粗估时间、更稳健的 ETA（中位数、首个超长准备任务异常值剔除、工具耗时回退、默认 30s/项并标注“粗估”），并移除无意义上的 indeterminate 进度条。npm 上需发布 `0.10.0` 后生效。
- 版本 `0.9.0`（功能基线）：自动监听 + 非下载工具失败/停滞/重试主动提示（toast + 告警）+ 常驻计时 + **移除无 todo 时的假 x/y / “本轮已完成步骤”**（只显示真实 todo 进度；没有计划时显示 `暂无 todo 计划` + 计时 + 当前动作）+ 强制计划与进度式汇报提示词 + **可持久化的“强制先写 todo 计划”开关（默认关；开启后 `tools.guard` 拦截未写计划时的非 todo 工具）** + 长步骤完成的正向提示 + 可选下载工具（headers / persistent cookies / HTTP(S)/SOCKS5 proxy + env auto / destination lock / Range resume）；已在本机 `desktop` profile 安装并启用（当前使用 npm 0.9.0）。
- **已在真实 DSH 进程内验证自动模式**：通过插件页/HMR 重载并刷新页面后，没有调用任何 `longstatus_*` 工具，插件自动捕获了当前会话的标题、`C:\DSH` 工作目录、正在执行的 `ops_bash` 工具调用；在本轮 `todo_write` 后，状态接口和浮窗自动显示 `2/4`、当前子任务、当前工具动作与耗时；全屏面板在 mock + 浏览器 e2e 中验证了多项目/会话（2 个不同项目、4/4 完成与事件时间线）。
- Node 测试：`cd dsh-plugin && node --test test/*.test.mjs`（23 项）：自动监视、插件注册、设置持久化、下载管理；传输测试覆盖自定义 headers、初始 Cookie、重定向 `Set-Cookie`、跨任务/重启持久化 Cookie、带认证的 HTTP 代理、HTTPS `CONNECT` 代理、带认证的 SOCKS5（http 与 https 目标）、环境变量 `HTTP_PROXY` + `NO_PROXY` 自动选择、任务内断线续传、跨任务取消后续传、服务器忽略 Range 的回退、无效代理拒绝、同一 destination 并发拒绝；自动监视测试覆盖非下载工具的失败、重试、长时间无结果和恢复告警，以及**无 todo 时不编造 x/y** 的回归测试；插件测试覆盖设置开关持久化、开启后无计划拦截 `ops_bash`、`todo_write` 放行、写计划后放行、长任务超长/超工具数拦截、重拆后放行和关闭后恢复；自动监视测试还覆盖首个超长任务异常值剔除、工具耗时回退、每项粗估/实际用时、长任务检测，以及模型流式帧的 start/chunk/end、字符/片段计数与模型阶段到工具阶段的切换。
- **真实 DSH 工具链路验证（v0.4.0）**：重载插件后工具 schema 已包含 `headers`/`cookies`/`proxy`/`resume`；实际调用 `longstatus_start_download` 传入自定义 header、Cookie、本地认证代理 URL 和 `expected_sha256`，成功下载 64 KB 并通过 SHA-256 校验。v0.5.0 新增 SOCKS5 / 持久 Cookie / 并发拒绝 / env 自动代理由上述 Node 传输测试和本地 HTTP/HTTPS/代理夹具覆盖。
- **真实 DSH 通用告警验证（v0.6.0）**：在 DSH 中执行一次 16 秒的 `ops_bash` 工具调用，插件状态/告警流自动产生 `tool/stall`（长时间无结果）并在工具返回后产生 `tool/recovered`；浏览器 e2e 同时验证了 toast、红色圆点、告警行和失败/重试提示，无页面 JS 错误。
- **真实 DSH 计时/真实 todo 验证（v0.8.0）**：HMR 重载后 `/dsh-longstatus/state` 当前会话的 `todo.total=4, percent=0.75`，且不再有 `fallbackPlan` 字段；无 todo 时折叠浮窗只显示本轮计时（例如 `任务监视 · 14s`），有 todo 时显示 `任务监视 · 3/4 · 6:40`。
- **浏览器 e2e 验证（v0.8.0）**：无 todo 会话中浮窗显示 `任务监视 · 9s`，卡片大数字 `—` / 标签 `暂无 todo 计划`，当前动作与已用时间正常显示；全屏面板顶部为 `暂无 todo 计划 · 本轮用时 …`，页面/面板中不出现“自动步骤”“本轮已完成步骤”或假 x/y 文本，无页面 JS 错误。
- **强制 todo 开关验证（v0.9.0）**：真实 DSH 中先把开关设为开，清空 todo 后调用 `ops_bash` 被 `tools.guard` 拒绝并返回“强制先写 todo 计划已开启：请先调用 todo_write…”；调用 `todo_write` 写回计划后同一工具放行；最终恢复为默认关闭。浏览器 e2e 验证浮窗卡片和全屏面板开关点击切换、开启态黑底高亮、POST 持久化及恢复关闭，无页面 JS 错误；Node 测试覆盖设置默认值/持久化与 guard 的拦截/放行逻辑。
- **长任务重拆与时间估算（v0.10.0）**：Node 测试覆盖长任务按时间或工具调用数触发、重拆后提示清除、工具耗时回退、首个 100 秒准备任务在后续 2 秒任务完成后被剔除、每项估计/实际用时；`node --check` 通过，widget 文本断言包含“粗估剩余”和“建议用 todo_write”。界面改动尚未重新跑浏览器 e2e，也未在真实桌面端刷新验证。
- **模型阶段反馈（v0.10.0）**：Node 测试覆盖 `agent/assistant-stream` 的 start/chunk/end、字符与片段计数、模型阶段用时/粗估及切换到工具阶段；使用生成的 mock 状态在 headless Edge 中渲染了新卡片，确认阶段条、模型输出行、每项时间和长任务提示可读且无溢出。真实 DSH 桌面端仍需在发布/安装新版后刷新验证。
- 浏览器 e2e（mock DSH 页面 + 真实本地服务）验证了浮窗卡片、全屏面板、todo 进度、无计划时的当前动作和完成状态，无页面 JS 错误。当前真实 DSH 实例截图见 `screenshots/longstatus-widget.png`、`screenshots/longstatus-panel.png`（旧 mock e2e 截图已移除）。

## 已知限制 / 后续

- 只有 agent 真实调用 `todo_write` 后，界面才显示 `x/y`、子任务列表和 ETA；没有写 todo 时不显示 x/y、不显示“本轮已完成步骤”，也不把工具调用数冒充成子任务进度，只保留计时和当前动作。提示词要求模型先写 todo；**硬门禁默认关闭**，模型仍可能不遵守。开启开关后，根会话在未写 todo 时非 `todo_write` 工具会被拒绝（模型会收到错误并应补写计划后重试）；子代理会话不受门禁影响。若模型在被拒绝后仍不写计划，需要用户关闭开关或手动要求它写 todo；简单任务建议关闭开关以避免额外一轮工具错误。
- **ETA 是估计，不是承诺**：已完成子任务不足、工具耗时波动大或任务超出预期时可能偏差；没有 todo 历史时会用工具耗时中位数或 30s/项的占位粗估，并在界面明确显示“粗估”。首个长任务要等后续快任务完成后才会被识别为异常值，在此之前 ETA 仍可能偏高。
- **长任务重拆是启发式，不会中断正在运行的工具**：时间/工具数阈值只在下一次工具调用前检查；子任务可能需要等到当前长工具返回后才能被要求重拆。强制模式下依赖模型按错误提示调用 `todo_write` 重拆；若模型不配合，可关闭开关或手动要求重拆。阈值可用 `DSH_LONGSTATUS_TODO_SPLIT_MS`（默认 90000）与 `DSH_LONGSTATUS_TODO_SPLIT_TOOLS`（默认 3）调整，默认估计可用 `DSH_LONGSTATUS_TODO_ESTIMATE_MS`（默认 30000）调整。
- **模型阶段反馈是活动指示，不是完成百分比**：字符/片段数只统计 DSH 的流式帧，不等于 token 数，也不展示思考内容；阶段条按“已用 / 粗估典型阶段时长”显示时间进度，粗估不足或超出时会明确标注/变红，不代表模型已经完成多少。模型典型时长默认 20s（可用 `DSH_LONGSTATUS_MODEL_ESTIMATE_MS` 调整），首次使用时误差可能较大；如果 DSH 不提供助手流事件，仍可用 step/assistant-message 计时回退，但没有实时字符/片段计数。
- 监视的是 DSH 会话事件，不解析终端子进程内部输出；一个长时间运行的 shell 命令会显示为“正在执行：终端：… · 已用 Ns”，直到工具返回。普通工具没有进度流，所以“长时间无结果”是启发式提示，不代表工具一定卡死；重试检测只识别“失败后 agent 再次用相同工具+相同参数调用”，无法识别工具内部的自动重试；工具内部错误若未体现为 tool error/result 也不会被检测。
- 主动提示（toast）只在 DSH 页面打开且插件脚本已加载时可见；页面刷新不影响事件状态，但已弹出的 toast 不会重放；DSH 重启后告警/事件历史清空。
- 状态与事件历史保存在 host 内存：页面刷新不影响监听；**DSH 进程重启后事件历史/计时会清空**（标题与 todo 集合会尽量从会话投影恢复，但需要新事件进入进行中状态）。空事件时浮窗显示等待。
- 监视当前 profile 内的所有会话（包括子代理会话）；没有按项目/会话过滤或暂停开关。
- 可选下载工具支持简单 HTTP(S) GET、headers/cookies、HTTP(S)/SOCKS5 代理、环境变量自动代理和 Range 续传；但**不支持 PAC 脚本/系统代理界面自动发现**，SOCKS 仅支持 SOCKS5（含 user/pass 认证），不支持自定义 CA/跳过 TLS 校验；Cookie 明文保存在 `~/.dsh/longstatus/cookies.json`，不自动从浏览器读取；服务器不支持 Range 时**协议上无法真正续传**，只能从头重下；下载任务本身在内存中，DSH 重启会终止进行中的任务（之后用相同 destination 再启动可续传 `.part`）。同一 destination 的并发任务现在会被拒绝（`destination busy`），不会互相覆盖。
- 界面为中文；未在 Windows 以外平台实机验证；已发布到 npm，可在 DSH「插件」页输入 `dsh-longstatus-monitor` 安装（`0.9.0` 起）；`0.10.0` 新增长任务重拆与粗估 ETA，需发布后在 npm 生效。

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
