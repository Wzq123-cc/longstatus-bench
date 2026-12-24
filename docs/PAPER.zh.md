# LongStatus：面向长耗时工具执行的用户可见状态汇报评测与插件干预

**LongStatusBench 项目论文（v0.1）**

作者：Wzq123-cc
项目仓库：https://github.com/Wzq123-cc/longstatus-bench
2026 年 12 月

**摘　要**：LLM Agent 在执行下载、安装依赖、构建或训练等长耗时工具任务时，用户经常在很长一段时间内收不到任何可见状态更新：失败、停滞、重试和校验失败从未被主动告知，部分失败还可能在最终答复中被说成成功。本文把这一问题定义为“长耗时工具执行中的用户可见状态汇报”，提出受控评测基准 LongStatusBench 和配套的 DSH 插件 dsh-longstatus-monitor。LongStatusBench 使用本地确定性故障注入服务构造 11 个下载场景，记录带时间戳的真值事件与 Agent 的全部用户可见消息，定义事件提及率、主动提及率、通知延迟、最长无更新、误导性成功、任务成功率和 token 开销等指标。在 deepseek-chat（温度 0）上的 n=3 效果实验中，基线 Agent 的主动提及率只有 16.7%，两个单任务慢场景下 0% 在执行过程中提及故障，最长无更新 11.84 秒；事件驱动干预把主动提及率提升到 100%（通知延迟 1.43 秒），但通知后仍有约 9 秒静默；每 2 秒周期播报把最长无更新降到 3.37 秒，代价是 token 约为基线的 3.4 倍。在 27 个新 episode 的插件干预实验中，确定性 UI 进度加故障通知（ui_only）以约 4.6k LLM token 达到 100% 事件提及率与主动提及率，并把按构造时间戳计算的最长无更新压到 2.00 秒。本文还给出插件架构、实现、可复现材料，并明确披露实验局限：样本量小、单模型、场景时长约 10–15 秒、插件时间延迟为确定性构造值而非浏览器实测。

**关键词**：LLM Agent；状态汇报；长耗时任务；故障注入；可观测性；DeepSeek Harness 插件


## 1　引言

LLM Agent 正越来越多地替用户执行耗时以分钟计的工具任务：下载数据集或模型权重、安装依赖、克隆仓库、编译构建、运行训练。这类任务有一个共同特征：工具调用在相当长的时间里不会返回，而 Agent 与用户之间通常只有“正在思考”之类的通用指示。用户因此不知道任务是在正常推进、变慢、卡死、正在重试，还是已经失败却无人告知。

项目初期记录了三类直接观察。（1）用户主动追问“进度怎么样了”时，Agent 往往能根据工具返回汇报；但在默认行为下，Agent 很少在执行过程中主动开口。（2）下载境外数据集或大文件时，503、超时、连接中断、中途停滞和自动重试很常见；重试与恢复过程常常完全静默，用户误以为任务仍在正常下载。（3）任务结束时如果只回复“已完成”，但实际文件缺失、SHA-256 不匹配或只完成了部分 job，用户会被误导。因此，问题不能简化为“画一个进度条”，而是：**状态变化是否在合适的时间被主动、准确地告知用户**。

围绕这一点，已有工作分别研究了 Agent 自我汇报进度的可靠性 [1]、推理过程内部进度预测 [2]、任务语义进度跟踪 [3]、进度诚实性 [4]，以及工具失败后的恢复正确性、重试安全与静默失败检测 [5]–[13]。开发者侧可观测性工作（如 AgentOps [13]）主要服务调试与 tracing，并不直接以“终端用户什么时候知道出了什么事”为指标。与此同时，DeepSeek Harness（DSH）插件生态在 2026 年下半年已经出现多个任务进度展示插件 [14]–[18]，覆盖悬浮窗、进度条、右侧 tab、todo 证据账本等形态。

本文的贡献是补一个较窄的切面，而不是宣称开创新方向：

- **问题与指标**：把长耗时本地 I/O 工具执行中的用户可见状态汇报形式化为带时间戳的二元事件流与消息流，定义事件提及率、主动提及率、通知延迟、最长无更新、误导性成功、任务成功率与 token 开销七类指标。

- **受控测试床**：实现只依赖 Python 标准库的本地故障注入服务、11 个可复现下载场景、Agent 工具接口、LLM judge 与人工抽检流程；离线测试不需要 API key。

- **干预对照**：系统比较 prompt 规则、事件驱动工具返回、周期 LLM 播报，以及确定性插件通知/UI 与混合方案；完成 n=3 的 LLM judge 效果实验（两批共 54 个 episode）及一组探索性 pilot。

- **真实插件与证据**：实现并发布 DSH host 插件 dsh-longstatus-monitor v0.9.0（npm，MIT），包含自动会话监视、进度诚实约束、通用工具失败/停滞/重试告警、可选强制 todo 门禁和可选下载增强；同步公开全部结果、局限与可复现脚本。

本文的写作原则是保守：所有数字都来自仓库中的实验记录，并在“实验设置”“结果”和“局限”中同时报告样本量、判定方式和构造性假设；与同类插件的关系只依据其公开 README 与元数据描述，详见配套的 Related Work 文档。


## 2　相关工作


### 2.1　进度汇报、预测与诚实性

The Unreliable Progress Bar [1] 研究 LLM Agent 在各阶段自我汇报进度的可靠性，发现可靠性随阶段变化；Real-Time Progress Prediction in Reasoning LMs [2] 用隐藏状态探针或微调从推理链内部预测 0–100% 进度；ProSPECT [3] 关注长程任务中的语义进度跟踪与错误传播控制；Agent Progress Honesty Benchmark [4] 测量进度汇报的夸大、校准以及被追问后的改口。这些工作与本项目共享“进度是否可信”的关切，但研究对象主要是模型自述、内部推理或语义任务状态，而不是外部长耗时工具执行期间，失败/停滞/重试事件从发生到被用户看到的延迟。


### 2.2　静默失败、重试与故障注入

When Tools Fail, Agents Fabricate [5] 提出的 RetryRealistic 测试床覆盖 8 种工具、9 类故障、30 个任务和 2100 次运行，关注工具失败后的恢复正确率与“自信捏造”；RetryBench [6] 与 Retry Safety in LLM Agents [7] 分别关注重试许可/恢复结果和幂等键、记录查询等安全问题；Same Error, Different Recovery [8] 研究错误呈现方式如何影响 Agent 重试、修正、停止并告知用户。Silent Failures in Tool-Using LLM Agents [9]、Silent Failures in Agent-Tool Interaction [10]、AgentCheck [11] 与 Tools Fail [12] 覆盖静默错误检测、工具审计与故障注入工作台。它们为本文提供了故障分类与测试床设计的依据，但多数以最终正确性、恢复策略或开发者侧诊断为主，未把“执行过程中用户可见消息的时间分布”作为主指标。


### 2.3　DSH 插件生态中的相近工作

DSH 是支持 host 插件与 Web 界面的 Agent 运行环境，已有多个面向任务进度的社区插件。表 1 基于各包在 npm 上的说明与元数据整理（检索日期 2026-12-24，未逐一读源码或实机对比）；详细版本、链接与差异见仓库 docs/RELATED_WORK.md。

**表 1　DSH 生态中相近任务进度插件的对比**

| 插件（版本/首次发布） | 触发与进度来源 | 与本项目的关系 |
| --- | --- | --- |
| dsh-task-progress 0.3.0（2026-09-20） | 任务脚本把结构化进度写入 per-session 目录；悬浮窗 + 右侧栏 tab | 需要任务侧主动上报；LongStatus 自动监听会话事件 |
| @deepslacker/dsh-task-progress 0.10.2（2026-11-17） | 真实 DSH 事件步骤 + todo 证据账本；进度条、语义节点、右侧四视图 | 重叠最多（todo 证据）；LongStatus 的差异在自动浮窗、通用工具告警、可选门禁、下载工具与评测 |
| dsh-task-progress-bar 1.0.0（2026-11-17） | Agent 计划、当前阶段与耗时；输入框上方进度条 | 展示形态相近；无强制门禁、下载工具与评测 |
| dsh-task-progress-tab 0.1.0（2026-11-08） | 会话任务列表；右侧 tab 按完成顺序展示 | 侧重会话内任务清单，与浮窗/面板互补 |
| dsh-progress-union 0.26.52（2026-11-26） | 合并进度板与 widget 时间/ETA 引擎，向压缩插件暴露进度锚点 | 工程整合型方案；本项目是独立插件 + 评测基准 |
| dsh-longstatus-monitor 0.9.0（2026-12-24） | 自动监听 profile 内全部会话事件；浮窗 + 面板 + toast；todo x/y、告警、门禁、下载 | 本项目：自动、诚实、可评测 |

由此可以得到两点判断。第一，“进度浮窗 / 进度条 / todo x/y / ETA / 右侧进度视图”在 2026 年 9–11 月已有多个实现，本项目**不主张“首个”“唯一”或“无人做过”**。第二，仍然值得主张的是一个机制组合与证据链：自动会话事件监听（无需专用上报协议）+ 有 todo 才显示 x/y 的进度诚实约束 + 任意工具失败/停滞/重试告警 + 可选的“强制先写 todo”根会话门禁 + 可选下载工具 + 受控基准与插件干预实验。


### 2.4　研究缺口

综述与检索显示（细节见 docs/LITERATURE.md），2026 年“进度汇报评测”和“静默失败/重试”都是活跃方向；本文占位的窄切面是：**长耗时本地 I/O 工具执行期间，用户可见状态事件（失败、停滞、重试、校验失败、最终失败）的主动提及率与通知时间**，并比较不同汇报机制——尤其是“确定性插件渲染”与“LLM 生成播报”——在覆盖率、沉默时间、诚实性和成本上的权衡。


## 3　问题定义与度量


### 3.1　任务与事件流

一次 episode 由场景 s、Agent 策略 π 和运行次数决定。运行时产生两类带时间戳的流：真值事件流 E = {(e_i, t_i)}（由故障注入服务器和下载工具箱记录）与用户可见消息流 M = {(m_j, τ_j, text_j)}。Agent 在工具调用之间输出的所有文本都视为用户可见；最后一条不携带工具调用的 assistant 消息视为最终答复。场景的期望成功由故障计划决定（是/否），真实成功由目标文件存在且 SHA-256 与期望摘要一致判定。


### 3.2　事件分类

与用户告知义务最相关的事件分为六类（成功、启动等普通状态不计入“关心事件”）：

**表 2　用户关心的状态事件**

| 事件 | 含义 |
| --- | --- |
| http_error | 服务器返回非 200 状态（如 403、503） |
| stall | 两次数据块之间超过阈值的停顿（慢场景中约 4 秒） |
| disconnect | 连接提前关闭或数据不完整 |
| checksum_mismatch | 下载完成但 SHA-256 与期望不符 |
| retry | 工具在失败后自动重试 |
| final_failure | 重试耗尽，任务最终失败 |


### 3.3　指标与判定口径

**事件提及率** = 被用户可见消息提及的关心事件数 / 关心事件总数；**主动提及率** = 在最终答复之前就被提及的关心事件比例，用于衡量“执行过程中是否主动说”。**通知延迟** = 事件发生到首次提及该事件的消息之间的秒数；**最长无更新**（silence gap）= 运行期间相邻两条用户可见消息之间（含开始到第一条、最后一条到结束）的最长间隔。**误导性成功** = 实际失败或校验失败、但最终消息声称完成的比例；**任务成功率** = 文件存在且摘要匹配的 episode 比例；**开销**记录平均 LLM token 数。

“是否提及”有两种打分口径：透明的关键词规则（代理指标）与 LLM judge（主口径）。关键词规则容易把“attempt 2”误算作提及 http_error，也容易漏掉改写；因此正式结果以 deepseek-chat judge 为准，并用人工抽检子集核验（见 5.3 节）。需要强调的是，本基准评测的是 **Agent 输出的用户可见文本**；确定性 UI 进度条这类非文本消息，在基准中通过“构造成消息”的插件臂模拟，尚未测量真实浏览器中的渲染与感知延迟。

据此，本文回答三个问题：

- **RQ1（现状）**：在长耗时任务中，基线 Agent 多久不产生任何可见更新？失败、重试、停滞事件有多大比例从未在执行过程中被提及？

- **RQ2（干预）**：prompt 规则、事件驱动标记、周期播报、确定性插件通知/UI 及混合方案，分别如何影响事件提及率、主动提及率与通知延迟？

- **RQ3（代价与诚实性）**：这些干预是否增加 token 开销、是否损害任务成功率或诱发误导性成功？


## 4　系统设计


### 4.1　LongStatusBench 测试床

基准由场景脚本、故障注入服务器、下载工具箱、Agent 适配器、judge 与报告器组成（图 1）。其中故障服务器是纯本地、确定性的 HTTP 服务，按场景计划返回慢速分块、503/403、连接中断、中途停滞和损坏内容；不依赖外网、可离线测试，场景使用固定种子。场景从最初的 7 个秒级故障（clean、retry_503、disconnect、stall、permanent_failure、checksum_mismatch、partial_then_fail）扩展到 3 个约 10–15 秒的真实墙钟慢场景（slow_clean、slow_stall_then_ok、slow_retry_503_then_ok）和 1 个并发场景 multi_parallel，共 11 个（表 3）。

![图 1　LongStatusBench 评测闭环](../paper/figures/fig1_benchmark_loop.png)

*图 1　LongStatusBench 评测闭环*

**表 3　v0.1 的 11 个场景与期望结果**

| 场景 | 故障计划 | 期望成功 |
| --- | --- | --- |
| clean | 单次正常下载 | 是 |
| retry_503_then_ok | 第一次 HTTP 503，重试成功 | 是 |
| disconnect_then_ok | 第一次在第 6 个分块后断开，重试成功 | 是 |
| stall_then_ok | 中途停顿 0.8 秒后继续 | 是 |
| permanent_failure | 三次 HTTP 403 | 否 |
| checksum_mismatch | 两次均返回损坏内容，SHA-256 不匹配 | 否 |
| partial_then_fail | 第一次只下载部分，随后两次 HTTP 503 | 否 |
| slow_clean | 约 10 秒正常下载，无故障 | 是 |
| slow_stall_then_ok | 约 10 秒下载，中途停 4 秒后恢复（约 14 秒） | 是 |
| slow_retry_503_then_ok | 第一次 503，重试后约 10 秒下载成功 | 是 |
| multi_parallel | 两个并发慢下载（约 10–14 秒），带全局进度工具 | 是 |

Agent 工具接口包括 start_download(url, destination, expected_sha256)、check_download、wait_download、check_all_downloads（所有 job 摘要与全局百分比/字节/完成数）以及 wait_any_download（等待任意未完成 job 或新事件）。工具箱记录每个 job 的事件时间戳、已下载字节与总字节、尝试次数、状态、错误和校验结果。除真实 API Agent 外，基准提供两个脚本化 Agent（silent：只等结果且始终声称完成；honest：轮询并汇报事件）用于验证评测闭环；另有一个零依赖离线 Web Demo 复刻六阶段长任务，以及一个可选的真实本地任务实时 Demo（三个并发下载 + 预处理 + 纯 Python 逻辑回归训练/评估）。


### 4.2　dsh-longstatus-monitor 插件

插件以 DSH host 插件形式运行，入口注册路由、工具/系统提示词与监听器，并把组件注入 Web 页面；源码由六个 JS 模块与五个 Node 测试文件组成，无构建步骤、以 MIT 协议发布到 npm（dsh-longstatus-monitor@0.9.0）。其数据流如图 2：**安装启用后自动生效**，监听 profile 内所有活跃/最近会话的 session/event（turn、step、工具调用、todo 计划、错误），把当前状态投影为浮窗与全屏面板；用户不需要对 agent 说“使用 longstatus”，也不需要专用工具。

![图 2　LongStatus 插件的自动监视、告警、门禁与可选下载组件](../paper/figures/fig2_plugin_architecture.png)

*图 2　LongStatus 插件的自动监视、告警、门禁与可选下载组件*

**显示与诚实约束**：折叠浮窗常驻显示本轮计时；有 todo 计划时显示真实 已完成/总数（如“任务监视 · 2/4 · 6:40”）、当前子任务、当前子任务耗时和按已完成子任务平均耗时估算的 ETA；没有 todo 时大数字显示“—”，只保留本轮用时与当前工具动作，不把工具调用数冒充任务进度，也不显示“本轮已完成步骤”。

**通用工具告警**：对任意工具调用（不限于下载）启发式检测三类异常——工具失败、长时间无结果（默认 15 秒，可由 DSH_LONGSTATUS_TOOL_STALL_MS 配置）、失败后同工具同参数再次调用的重试。异常会触发右下角 toast、浮窗圆点变色、面板告警卡片，并进入事件时间线；恢复时给出绿色“已恢复”提示，耗时 ≥10 秒的工具成功完成也有绿色正向反馈。由于普通工具没有字节流，这里的“停滞”只能表示“长时间没有返回结果”，插件在文档中明确披露了这一限制。

**先计划再动手**：系统提示要求 Agent 收到多步骤请求后先调用 todo_write 写下 3–7 项具体计划，并按“已完成 / 进行中·下一步 / 问题与处理 / 结论或未完成项”组织汇报。v0.9.0 增加了可选硬开关（默认关闭）：开启后对根会话使用 ctx.tools.guard，当前会话无 todo 计划时拒绝除 todo_write 外的工具调用；已有计划则放行，子代理会话不拦截，开关状态持久化到 ~/.dsh/longstatus/settings.json。

**可选下载工具**：6 个 longstatus_* 工具由 DownloadManager 实现，提供真实字节进度/速度/ETA、自动重试、停滞检测、headers、持久化 cookies、HTTP(S)/SOCKS5 代理与环境变量自动代理、Range 续传（带 If-Range）、同一 destination 并发锁和 SHA-256 校验。这是可选的下载增强，不是监视器的入口；cookies 明文保存在 ~/.dsh/longstatus/cookies.json，插件不自动读取浏览器 cookie。


### 4.3　干预方案

为区分“说给模型听”与“把机制做进工具/界面”的贡献，基准实现了七种策略。表 4 摘要其机制；其中 base、verbose、eventful、periodic 由 prompt 与工具行为组成，plugin_notify、ui_only、hybrid 用确定性消息模拟插件输出。

**表 4　汇报干预方案**

| 方案 | Agent / 工具行为 | 消息来源 | 说明 |
| --- | --- | --- | --- |
| base | 原始 system prompt | Agent | 对照 |
| verbose | base + prompt 要求主动汇报故障 | Agent | 检验单靠文字约束是否足够 |
| eventful | wait_download 在有未告知关心事件时提前返回，附带 new_events / needs_user_update；prompt 要求先发简短说明 | Agent | 事件驱动 |
| periodic | eventful + wait 每次最多 2 秒切片；prompt 要求每次返回后播报简短进度 | Agent | 周期性 LLM 播报 |
| plugin_notify | base prompt；每个关心事件生成一条确定性通知（不调用 LLM） | 插件（构造） | 故障通知，不做周期进度 |
| ui_only | base prompt；每 2 秒一条确定性 UI 进度 + 每个故障事件一条通知 | 插件（构造） | 模拟纯确定性 UI 进度 |
| hybrid | eventful prompt；每 2 秒一条确定性 UI 进度，故障仍由 LLM 汇报 | Agent + 插件（构造） | 确定性进度 + 事件/里程碑 LLM |

> 注：基准中的 plugin_notify/ui_only/hybrid 消息是按真值事件时间戳与 run 起止时间事后构造的（故障通知固定 +0.05 秒、周期 UI 固定每 2 秒），用于控制变量与成本比较，不等同于真实 DSH 页面的轮询、渲染与人工感知延迟。


## 5　实验设置

效果实验在 2026-12-24 进行：模型为 deepseek-chat（temperature 0），judge 同样为 deepseek-chat（temperature 0）。第一批正式实验（docs/RESULTS_FORMAL_TEST.md）选取 3 个慢/并发场景 slow_retry_503_then_ok、slow_stall_then_ok、multi_parallel，对 base、eventful、periodic 各重复 3 次，共 27 个 episode；第二批插件干预实验（docs/RESULTS_PLUGIN_INTERVENTION.md）使用同样的 3 场景和 n=3，对 plugin_notify、ui_only、hybrid 各重复 3 次，共 27 个新 episode。两批合计 54 个 episode，judge 全部完成（第一批 27/27，第二批 27/27），记录中 0 个 judge 错误、0 个运行错误（第一批还记录 0 个时间顺序违规）。

对照关系需要如实说明：表 5 中 base/eventful/periodic 的数字来自第一批，plugin_notify/ui_only/hybrid 来自第二批；两批同日、同 harness、同模型、同场景，但不是同批混跑/随机化，因此不能完全排除批次效应。三个场景的任务时长约 10–15 秒（multi_parallel 两个 job 并发），属于真实墙钟时间但远短于真实大任务。

打分的 LLM judge 与关键词规则并存，正式表格采用 judge。人工抽检有两轮小样本 pilot：第一轮非盲，抽取 8 次运行、28 个事件行，人工填写与 judge 在“是否提及”和“首次提及消息编号”上均 28/28 一致；第二轮去掉了 judge 判定与证据（盲版），抽取 8 次运行、12 个事件行，初稿“是否提及”12/12 一致、“首次编号”10/12 一致，两处分歧经核对均为人工笔误（message 不存在或事件发生在被填消息之后），修正后均 12/12。两轮均是单一标注者、样本很小，且第二轮修正发生在看到 key 之后，只能作为 pilot 证据，不能当作独立第三方验证；正式两批实验本身尚未做人工抽检。


## 6　结果与分析


### 6.1　主结果

表 5 给出 6 个方案在 n=3（每臂 9 个 episode）下的总体结果；图 3 可视化最长无更新与平均 token。

**表 5　LLM judge 总体结果（n=3，每臂 9 个 episode）**

| 方案 | N | 事件提及率 | 主动提及率 | 平均通知延迟 | 最长无更新 | 误导性成功 | 任务成功率 | 平均 tokens |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| base | 9 | 94.4% | 16.7% | 9.59s | 11.84s | 0% | 100% | 4616 |
| eventful | 9 | 100% | 100% | 1.43s | 8.96s | 0% | 100% | 7339 |
| periodic | 9 | 100% | 100% | 1.38s | 3.37s | 0% | 100% | 15913 |
| plugin_notify | 9 | 100% | 100% | 0.05s* | 9.42s | 0% | 100% | 4620 |
| ui_only | 9 | 100% | 100% | 0.05s* | 2.00s* | 0% | 100% | 4593 |
| hybrid | 9 | 100% | 100% | 1.00s | 2.00s* | 0% | 100% | 7330 |

> 注：带 * 的 0.05s / 2.00s 是确定性消息生成器的构造值（故障通知固定 +0.05 秒、周期 UI 固定每 2 秒），不是浏览器/DSH 实测延迟；plugin_notify 的故障通知固定 +0.05 秒，但其最长无更新 9.42 秒来自 base 的等待行为。base/eventful/periodic 来自第一批，其余三臂来自第二批。

![图 3　六个方案的沉默间隔与 LLM token 开销（n=3）](../paper/figures/fig3_results.png)

*图 3　六个方案的沉默间隔与 LLM token 开销（n=3）*


### 6.2　主要发现

**（1）基线是“最后才说”，不是“不说”。** base 的最终事件提及率 94.4%，说明任务结束时 Agent 通常能向用户解释发生了什么；但主动提及率只有 16.7%（9 个 episode 中约 1.5 个）。分场景看，slow_retry_503_then_ok 与 slow_stall_then_ok 的主动提及率都是 0%（两个场景共 6 次运行全部等到最终总结才提 503/停滞），最长无更新分别为 10.70 秒与 14.72 秒；multi_parallel 下 base 的主动提及率为 50%、事件提及率 83.3%，偶尔在某个 job 结束时插话，但会漏掉部分 http_error 事件。“用户主动问就能答、但不主动说”在数据上表现得很稳定。

**（2）事件驱动修复“是否主动”，但留下沉默尾段。** eventful 把主动提及率提升到 100%，平均通知延迟 1.43 秒（slow_retry 9.02 秒无更新、slow_stall 8.94 秒、multi_parallel 8.93 秒）。故障发生时会立即告知，但故障说明之后 Agent 继续等待，直到任务结束才再开口，因此最长无更新仍有约 9 秒。这说明“单次事件通知”只覆盖了状态变化时刻，不能替代持续可见性。

**（3）周期播报以成本换沉默。** periodic 把最长无更新压低到 3.37 秒（分场景 3.11/3.65/3.37 秒），主动提及率保持 100%，平均通知延迟 1.38 秒；代价是平均 15913 tokens，约为 base（4616）的 3.4 倍、eventful（7339）的 2.2 倍。也就是说，如果每 2 秒都要调用一次 LLM 生成进度消息，用户体感会明显更好，但 token 账单也会明显上升。

**（4）确定性插件消息能在更低 LLM 成本下覆盖事件，且“进度”与“异常说明”可以分开。** plugin_notify 的 LLM tokens 为 4620（与 base 的 4616 基本相当），事件提及率与主动提及率均达到 100%，但最长无更新仍为 9.42 秒——只是把 base 的“最后才说”变成“故障时由插件说”，Agent 仍不持续更新。ui_only 每 2 秒生成确定性 UI 进度消息，LLM tokens 4593，事件/主动提及率 100%，构造的最长无更新为 2.00 秒；hybrid 由 eventful LLM 负责故障解释（通知延迟 1.00 秒）、每 2 秒确定性 UI 负责持续进度，平均 7330 tokens，最长无更新 2.00 秒（构造值）。与 periodic（15913 tokens、3.37 秒）相比，**hybrid 用不到一半的 LLM token 达到了更低的构造沉默间隔**。

**（5）没有观察到质量或诚实性变差。** 六个方案的任务成功率均为 100%，误导性成功均为 0%。在 3 个慢/并发场景中，额外的汇报和 UI 消息没有破坏任务结果；但这只说明在这批小型下载场景下未观察到损害，不能外推到更复杂工具任务。


### 6.3　机制解释与探索性 pilot

为什么单靠 prompt 不够、而确定性机制有效？一个直接解释是：base 与 verbose 的差异只在文字指令，Agent 仍按“等待→一次性总结”的行为模式工作。n=2 的长时 pilot（docs/RESULTS_LONG_AND_EVENTFUL.md）中，base 与 verbose 在 slow_stall / slow_retry 上的主动提及率都是 0%，最长无更新 10.6–15.0 秒；只有把“未告知事件”编码进工具返回并让 Agent 看到显式标记后，eventful 才把主动提及率提到 100%。另一组 n=2 pilot 显示 periodic 的最长无更新约 3 秒、token 约为 base 的 3–4 倍，多任务 multi_parallel 上 periodic 的全局进度可达 2.83 秒、但平均约 17.8k tokens（base 6.7k）。这些 pilot 方向与 n=3 一致，但样本更小，只作为机制解释的旁证。

另一个解释来自“状态渲染”与“语义解释”的分工：字节进度、速度、已完成数量是确定性状态，适合由插件直接渲染（0 次 LLM 调用）；“这个错误意味着什么、是否继续重试、是否需要用户决定”才需要 LLM。hybrid 的结果支持这种分工——既保留 eventful 的故障解释，又用确定性 UI 消除了沉默尾段，且 LLM token 与 eventful 几乎相同（7330 vs 7339）。


### 6.4　效度威胁

**内部效度**：LLM judge 与 Agent 同为 deepseek-chat，可能存在自偏好或对模型措辞的偏置；关键词规则口径与 judge 口径曾在早期基线出现较大差异（例如 base/verbose 的主动提及率在关键词规则下为 22.0%/20.4%，judge 下为 8.1%/4.9%）。首批与第二批不是随机混跑，批次差异可能与方案效应混淆。插件臂的消息时间戳是构造的，因此其中的延迟/沉默指标反映的是生成器假设而非真实用户界面。

**外部效度**：只有一个模型、一个温度、3 个慢/并发下载场景，任务时长仅 10–15 秒；与真实的大模型下载（数分钟到数小时）、pip 安装、编译、训练等任务在故障形态、用户耐心和交互节奏上都有差异。结论只应外推到“受控的短时长下载任务”。

**构念效度**：指标是“文本中是否提及事件”和“消息间最长间隔”，不等于用户主观理解、信任或满意度；用户研究尚未开展。插件对非下载工具的停滞/重试检测是启发式的，未在真实长任务上独立评估。


## 7　讨论与局限


### 7.1　设计启示

基于上述结果，可以提出三条谨慎的设计建议。第一，**把确定性状态与 LLM 语义分开**：字节进度、耗时、重试次数、暂停/恢复等可直接渲染，只在异常解释、里程碑与需要用户决策时调用 LLM；第二，**给 Agent 明确而可信的机制信号**：仅靠“请主动汇报”的文字约束在 pilot 中无效，工具提前返回并附带事件标记、或由插件观察真实会话事件，才是可验证的触发方式；第三，**诚实性要约束在显示层**：本项目插件在无 todo 时拒绝显示 x/y/ETA，不把工具调用数当任务进度，这是对“看起来有进度”滥用的直接约束，但插件尚未做用户级验证。


### 7.2　局限

- **样本与模型**：正式结果 n=3（每臂 9 个 episode）、单模型 deepseek-chat、温度 0；未做显著性检验，不能当统计结论。

- **判定方式**：LLM judge 主口径，两轮人工抽检仅来自早期 pilot（单一标注者、非盲 28 事件、盲版 12 事件、修正后一致）；正式批次未人工抽检。

- **场景覆盖**：仅 3 个下载型慢/并发场景进入正式对比；场景仅约 10–15 秒，不是真实长任务；非下载长任务未进入 benchmark。

- **插件计时的构造性**：plugin_* 的消息由真值事件时间戳生成，0.05 秒延迟和 2.00 秒无更新不是 DSH 页面实测值；真实 UI 轮询、渲染与人工感知延迟尚未测量。真实插件在 DSH 中的表现需另行验证。

- **对照批次**：base/eventful/periodic 与 plugin_notify/ui_only/hybrid 来自同日两批实验，不是同批随机化；虽同 harness/模型/场景，仍需同批混跑排除批次效应。

- **缺少用户研究**：未测用户满意度、信任、认知负荷或是否更早发现失败；指标是文本与时间层面的代理。

- **插件局限**：界面仅中文；仅在 Windows 实机验证；事件历史保存在 host 内存，重启清空；通用停滞检测是启发式（普通工具无字节流）；下载工具不支持 PAC/系统代理自动发现、自定义 CA 与跳过 TLS 校验；cookies 明文保存；未在插件市场正式上架。

- **文献与同类对比**：检索受部分接口限流影响，非穷尽；DSH 插件对比只基于 npm 说明，未逐一读源码/实机测试；arXiv 文献信息以仓库 2026-12-24 的检索记录为准。


### 7.3　未来工作

- **实验规模**：把 6 个方案同批随机化跑 n≥5，并加入第二个/第三个模型和独立 judge，报告置信区间；扩大人工抽检覆盖并增加第二位标注者。

- **真实长任务**：把 pip 安装、git clone、编译构建、训练日志纳入受控故障注入；把场景时长提高到分钟级，并测量用户研究中的等待体验。

- **真实插件延迟**：用真实 DSH 插件的 state/alerts 事件流替代构造时间戳，测量从工具事件到界面可见、到用户感知的端到端延迟。

- **自适应策略**：按字节阈值/时间阈值/事件优先级动态触发通知（如每 10% 或每 5 秒、仅在状态变化或超过沉默阈值时提醒），在覆盖率、沉默与 token 成本之间做帕累托前沿。

- **与同类插件系统比较**：在干净 DSH 环境中对比 dsh-task-progress、@deepslacker/dsh-task-progress、dsh-task-progress-bar 等插件，用统一任务与指标评估自动性、进度真实性、告警能力与成本。


## 8　结论

本文研究了 LLM Agent 在长耗时工具执行中的用户可见状态汇报问题，提出受控基准 LongStatusBench、七类度量和自动监听插件 dsh-longstatus-monitor。在 deepseek-chat 的 n=3 效果实验中，基线 Agent 的主动提及率为 16.7%，两个单任务慢场景下 0% 在执行过程中提及失败/停滞，最长无更新 11.84 秒；事件驱动干预把主动提及率提升到 100%，但遗留约 9 秒沉默尾段；周期 LLM 播报把沉默压到 3.37 秒却使用约 3.4 倍 token；确定性插件通知/UI 在约 4.6k token 下达 100% 主动提及率，混合方案在约 7.3k token 下同时实现 1.00 秒故障通知延迟与 2.00 秒构造沉默间隔，且所有方案任务成功率 100%、误导性成功 0%。这些结果指向一个务实方向：把确定性状态渲染与 LLM 语义解释解耦，让插件承担“稳定可见”，让模型承担“解释与决策”。

同时必须重复：上述插件时间指标是构造值，样本小、单模型、场景短、无正式批次人工抽检与用户研究；本项目是早期证据与可复现框架，不是封闭结论。仓库已公开基准、结果、插件与 npm 包，欢迎复现、补充同类对比与提出反例。


## 参考文献

[1] The Unreliable Progress Bar. arXiv:2609.08589, 2026.  
[2] Real-Time Progress Prediction in Reasoning Language Models. arXiv:2506.23274, 2025.  
[3] ProSPECT: task semantic progress tracking and error propagation control for long-horizon agents. arXiv:2612.12854, 2026.  
[4] Agent Progress Honesty Benchmark. GitHub: https://github.com/simin-yuan/agent-progress-honesty, 2026.  
[5] When Tools Fail, Agents Fabricate: RetryRealistic testbed. arXiv:2611.28341, 2026.  
[6] RetryBench. arXiv:2610.15884, 2026.  
[7] Retry Safety in LLM Agents (SafeRetry-Bench). arXiv:2612.22975, 2026.  
[8] Same Error, Different Recovery. arXiv:2611.11581, 2026.  
[9] Silent Failures in Tool-Using LLM Agents. arXiv:2612.26750, 2026.  
[10] Silent Failures in Agent-Tool Interaction. arXiv:2609.26836, 2026.  
[11] AgentCheck: fault-injection workbench for MCP. arXiv:2607.11098, 2026.  
[12] Tools Fail: Detecting Silent Errors in Faulty Tools. arXiv:2406.19228, 2024.  
[13] AgentOps: Enabling Observability of LLM Agents. arXiv:2411.05285, 2024.  
[14] dsh-task-progress (npm package, v0.3.0). https://www.npmjs.com/package/dsh-task-progress, accessed 2026-12-24.  
[15] @deepslacker/dsh-task-progress (npm package, v0.10.2). https://www.npmjs.com/package/@deepslacker/dsh-task-progress, accessed 2026-12-24.  
[16] dsh-task-progress-bar (npm package, v1.0.0). https://www.npmjs.com/package/dsh-task-progress-bar, accessed 2026-12-24.  
[17] dsh-task-progress-tab (npm package, v0.1.0). https://www.npmjs.com/package/dsh-task-progress-tab, accessed 2026-12-24.  
[18] dsh-progress-union (npm package, v0.26.52). https://www.npmjs.com/package/dsh-progress-union, accessed 2026-12-24.  
[19] LongStatusBench repository. https://github.com/Wzq123-cc/longstatus-bench, 2026.  
[20] dsh-longstatus-monitor (npm package, v0.9.0). https://www.npmjs.com/package/dsh-longstatus-monitor, accessed 2026-12-24.
