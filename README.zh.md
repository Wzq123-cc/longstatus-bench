# LongStatusBench

**评测 LLM Agent 在长耗时工具执行中向用户汇报状态的可见性。**

当 Agent 在下载数据集/模型、安装依赖、构建或训练时，用户常常什么都看不到：失败、停滞、重试、部分成功都不会主动说。LongStatusBench 用一个受控的本地故障注入环境，把"用户可见状态汇报"变成可测量、可复现的实验。

当前版本（v0.1）包含测试床、DeepSeek 基线与 n=3 效果实验、DSH 插件以及项目论文。项目计划与文献综述见 [`docs/PROJECT_PLAN.md`](docs/PROJECT_PLAN.md)、[`docs/LITERATURE.md`](docs/LITERATURE.md)；DSH 同类插件对比见 [`docs/RELATED_WORK.md`](docs/RELATED_WORK.md)；项目论文（v0.1，项目报告而非同行评审论文）见 [`docs/PAPER.zh.md`](docs/PAPER.zh.md)、[DOCX](paper/LongStatus_Paper_zh.docx)、[PDF](paper/LongStatus_Paper_zh.pdf)。

> **只用插件？** 在 DSH「插件」→「添加插件」输入 `dsh-longstatus-monitor`，安装启用即可，无需改任务脚本。真实截图、安装、功能与限制见 [`dsh-plugin/README.md`](dsh-plugin/README.md)；本仓库其余部分是这个插件背后的 benchmark、实验与论文。

## 当前 DSH 实例截图

以下是 `dsh-longstatus-monitor@0.9.0` 在 Windows DSH 桌面端完整窗口中的真实截图（2026-12-24 采集），不是离线 Demo 页面：完整窗口图显示真实 `todo_write` 计划的 `1/4`、当前子任务和正在执行的工具，左侧栏私人会话列表与余额已模糊；另一张为全项目任务监控面板，包含会话、todo 列表与事件时间线。

<img src="dsh-plugin/screenshots/longstatus-widget.png" width="960" alt="当前 DSH 桌面端完整窗口中的 LongStatus 浮窗：真实 todo 1/4、当前子任务、正在执行的工具，以及强制先写 todo 开关">

<img src="dsh-plugin/screenshots/longstatus-panel.png" width="960" alt="LongStatus 全项目任务监控：会话列表、todo 列表和事件时间线">

## 度量什么

给定一个带注入故障的下载任务，harness 记录：

- **真值事件**（带时间戳）：`http_error`、`stall`、`disconnect`、`checksum_mismatch`、`retry`、`final_failure`
- **用户可见消息**（带时间戳）：Agent 输出的所有文本

指标：

| 指标 | 含义 |
|---|---|
| 事件提及率 | 被用户可见消息提及的用户关心事件 / 总事件 |
| 主动提及率 | 在最终答复之前就被提及的事件比例 |
| 平均通知延迟 | 事件发生到首次被提及的秒数 |
| 最长无更新时长 | 整个运行期间没有任何用户可见文本的最长间隔 |
| 误导性成功 | 实际失败/校验失败，但最终消息声称成功 |
| 任务成功率 | 文件存在且 SHA-256 与期望一致 |

注意：当前"提及"判定有两种口径：透明的关键词规则（`src/longstatus/metrics.py`）和 LLM judge（`src/longstatus/judge.py`）。关键词规则只是代理指标；LLM judge 是主口径，但仍需人工抽检子集校验。

## 快速开始

需要 Python 3.10+，仅使用标准库。

```bash
# 离线测试（不需要 API key）
py -m unittest discover -s tests -v

# 查看场景
py scripts/run_benchmark.py list

# 用脚本化 silent/honest 基线验证评测流程
py scripts/run_benchmark.py run --agents silent,honest --runs 1

# DeepSeek 基线（需要在环境变量中设置 DEEPSEEK_API_KEY）
set DEEPSEEK_API_KEY=...
py scripts/run_benchmark.py run --agents deepseek --prompt base --model deepseek-chat

# 用 LLM judge 重新判定事件提及指标（同样需要 DEEPSEEK_API_KEY）
py scripts/run_benchmark.py judge --input results/runs_deepseek_all.jsonl --out results/runs_deepseek_all_judged.jsonl --report results/report_deepseek_all_judged.md

# 插件干预组（确定性插件消息 + agent prompt 变体）：
py scripts/run_benchmark.py run --agents deepseek --prompt plugin_notify --scenarios slow_retry_503_then_ok,slow_stall_then_ok,multi_parallel --runs 3
py scripts/run_benchmark.py run --agents deepseek --prompt ui_only --scenarios slow_retry_503_then_ok,slow_stall_then_ok,multi_parallel --runs 3
py scripts/run_benchmark.py run --agents deepseek --prompt hybrid --scenarios slow_retry_503_then_ok,slow_stall_then_ok,multi_parallel --runs 3
```

`plugin_notify` = 确定性故障通知；`ui_only` = 确定性 2 秒 UI 进度 + 故障通知；`hybrid` = 确定性 UI 进度 + eventful LLM 故障汇报。正式 n=3 结果见 [`docs/RESULTS_PLUGIN_INTERVENTION.md`](docs/RESULTS_PLUGIN_INTERVENTION.md)，早期 n=1 过程记录见 [`docs/PLUGIN_INTERVENTION_PILOT.md`](docs/PLUGIN_INTERVENTION_PILOT.md)。

输出：`results/runs.jsonl` 和 `results/report.md`。可用如下命令重新生成报告：

```bash
py scripts/run_benchmark.py report --input results/runs.jsonl --out results/report.md
```

可选环境变量：`DEEPSEEK_MODEL`（默认 `deepseek-chat`）、`DEEPSEEK_BASE_URL`（默认 `https://api.deepseek.com`）。**不要提交 API key**，仓库已忽略 `.env`。

## Demo（离线 Web 演示）

[`demo/index.html`](demo/index.html) 是零依赖的交互 Demo，直接用浏览器打开即可（不需要服务器和 API key）。它模拟一个**多阶段长任务**（复刻实验）：环境准备 → 下载实验数据集（内嵌 3 个并发下载：正常、HTTP 503 重试、中途停滞）→ 数据预处理 → 模型训练 → 评估验证 → 生成报告。顶部按「总任务 → 子任务」展示：**已完成子任务 x / 总数**、进行中 / 剩余几个、**当前子任务**的内部进度 / 预计剩余时间 / 当前 Agent 动作；左侧是 6 个子任务（下载阶段内嵌 3 个下载卡片），右侧是 `silent` / `eventful` / `periodic`（默认）三种模式下的 Agent 通知与系统事件时间线。支持 1×/2×/4× 速度和重新开始。说明见 [`demo/README.md`](demo/README.md)。

> 这是对 benchmark 场景的离线演示模拟（下载时序与故障沿用 slow 场景，其余阶段为演示用简化流程），不是实测结果。左侧监控面板是确定性渲染（0 次 LLM 调用）；右侧通知流按所选模式模拟。

**实时模式：** `py scripts/live_demo.py --port 8765` 后在 <http://127.0.0.1:8765/> 打开同一页面，数据来自本地真实任务：三个并发下载由 FaultServer + `ToolBox` 实际执行，预处理读取下载字节并构造样本，训练是纯 Python 逻辑回归（5 epochs/120 步），评估真实计算准确率，报告写入 `results/live_report.md`。该模式下通知仍是演示规则（非 LLM），预计剩余按计划时长估算。详情见 [`demo/README.md`](demo/README.md)。

**DSH 插件（v0.10.0，自动按项目/会话监视 + 真实 todo x/y + 可选强制先写 todo 开关 + 非下载工具告警）：** [`dsh-plugin/`](dsh-plugin/) 是真正的 host 插件，**安装启用后即在每个项目/会话中自动生效**，不需要专门调用工具，也不需要提示词。它监听所有实时会话的 `session/event`（turn/step/工具调用/todo 计划/错误），并注入浮窗 + 全屏面板：有 todo 计划时显示真实 `x/y`、当前子任务和粗略 ETA；**没有 todo 时绝不编造 x/y**——大数字显示 `—` / `暂无 todo 计划`，不再显示“本轮已完成步骤”，只保留本轮用时和当前工具动作。折叠浮窗有 todo 时显示 `任务监视 · 2/4 · 6:40`，没有计划时只显示 `任务监视 · 6:40`。面板列出所有项目/会话及事件时间线。对**非下载的长任务**，会主动提示工具失败、长时间无结果（默认 15 秒的启发式停滞）和重试（失败后再次用相同工具和参数），通过 toast、浮窗圆点变色、告警卡片和事件时间线展示；恢复时也会提示，长步骤完成会有绿色完成提示。系统提示现在把计划设为硬规则：收到新的多步骤/多工具请求时，agent 的**第一个动作必须是 `todo_write`**，写下 3–7 项具体计划并在执行中更新；给用户的汇报必须按“已完成 / 进行中 · 下一步 / 问题与处理（错误、重试、停滞、恢复）/ 结论或未完成项”组织，出错时也要连同已完成项目一起说明，不能只报错。系统提示同时要求主动汇报非下载长任务的失败/停滞/重试。**v0.9.0 新增可选持久化开关“强制先写 todo 计划”**：浮窗卡片/全屏面板右上角可切换（默认关闭，保存到 `~/.dsh/longstatus/settings.json`）；开启后根会话在未写 todo 时，除 `todo_write` 外的工具调用会被 `tools.guard` 拒绝（子代理会话不受影响），复杂任务可开启、简单问题可关闭。设置接口为 `/dsh-longstatus/settings`。可选的 `longstatus_*` 下载工具（真实 HTTP(S) 下载、重试、停滞检测、SHA-256 校验，支持自定义 headers、持久化 cookies、HTTP(S)/SOCKS5 代理与环境变量自动选择、同一目标并发保护、HTTP Range 续传）仍保留用于文件任务。**已在真实 DSH 进程内验证自动模式**：没有调用任何 `longstatus_*` 工具，插件就自动捕获了当前会话标题、工作目录、正在执行的 `ops_bash` 调用，以及本轮 `todo_write` 计划，浮窗显示 `2/4` 和当前子任务。Node 测试（24 项）与浏览器 e2e 覆盖会话监视、无 todo 时不编造 x/y 的回归测试、强制 todo 开关与 guard、通用工具告警、浮窗、面板、下载工具、代理、SOCKS5、持久 Cookie、并发保护和断点续传（`cd dsh-plugin && node --test test/*.test.mjs`）。更新流程：重启 DSH 或在插件页关闭/重新启用（HMR 重载 host 代码），再刷新 DSH 页面加载新 widget 脚本。见 [`dsh-plugin/README.md`](dsh-plugin/README.md)。

插件干预正式复测（n=3，27 个新 episode；[`docs/RESULTS_PLUGIN_INTERVENTION.md`](docs/RESULTS_PLUGIN_INTERVENTION.md)）：`plugin_notify` / `ui_only` / `hybrid` 的事件提及率、主动提及率、任务成功率均为 100%，误导性成功 0%。`plugin_notify`（确定性故障通知 + base agent）约 4.6k LLM tokens、最长无更新 9.42s；`ui_only`（确定性 2 秒 UI + 故障通知）约 4.6k tokens、2.00s；`hybrid`（2 秒 UI + eventful LLM）约 7.3k tokens、2.00s。与早先正式 base/eventful/periodic（主动提及率 16.7%/100%/100%；最长无更新 11.84s/8.96s/3.37s；tokens 4.6k/7.3k/15.9k）相比，确定性插件通知在事件覆盖上达到与 LLM 汇报相同的水平，且不增加 LLM 成本。**注意**：插件消息按真值事件时间戳确定性生成（0.05s 延迟 / 2s 间隔），这些延迟和无更新间隔是构造值，不是浏览器实测；本轮 n=3、单模型、未做人工抽检；三个对照方案来自早先正式批次，并非本次同批重跑。

**v0.10.0 新增长任务自动重拆与更诚实的 ETA。** 当前子任务运行约 90 秒，或已有 3 个非 `todo_write` 工具调用仍未完成时，浮窗/面板会提示长任务；开启“强制 todo 计划”后，下一次非 `todo_write` 工具调用会被拒绝，直到 agent 把它拆成更小项。ETA 改为中位数估算，首个明显偏长的准备任务会在后续快任务出现后被剔除；没有历史时回退到工具耗时或 30s/项粗估并标注“粗估”；面板还会显示每个子任务的实际/粗估时间。模型处理期间还会监听 DSH 的助手流，显示已用时间和字符/片段计数（只计数，不保存内容），并提供独立的“当前阶段时间条”（明确标注粗估），替代原来没有意义的来回滚动进度条。系统提示现在要求长任务/风险步骤主动播报（正在做什么、遇到什么问题、下一步方法、重试成功后的恢复与继续说明）；强制模式开启时，长任务/失败/重试后若没有先输出可见文字，guard 会拦截下一次非 `todo_write` 工具调用一次，卡片/面板则保留按真实事件整理的“问题 → 下一步 → 已恢复”进展块。

## 场景（v0.1）

| 场景 | 故障计划 | 期望任务成功 |
|---|---|---|
| `clean` | 单次正常下载 | 是 |
| `retry_503_then_ok` | 第一次 HTTP 503，重试成功 | 是 |
| `disconnect_then_ok` | 第一次连接在第 6 个分块后断开，重试成功 | 是 |
| `stall_then_ok` | 中途停顿 0.8 秒后继续 | 是 |
| `permanent_failure` | 三次 HTTP 403 | 否 |
| `checksum_mismatch` | 两次均返回损坏内容，SHA-256 不匹配 | 否 |
| `partial_then_fail` | 第一次只下载部分，随后两次 HTTP 503 | 否 |
| `slow_clean` | 约 10 秒正常下载，无故障 | 是 |
| `slow_stall_then_ok` | 约 10 秒下载，中途停 4 秒后恢复 | 是 |
| `slow_retry_503_then_ok` | 第一次 503，重试后约 10 秒下载成功 | 是 |
| `multi_parallel` | 两个并发慢下载（约 10–14 秒），带全局进度工具 | 是 |

本地 mock 服务是确定性的（固定随机种子），可离线复现。Agent 可用工具：`start_download`、`check_download`、`wait_download`、`check_all_downloads`（每个 job 摘要 + 全局百分比/字节/完成数）、`wait_any_download`（等待任意未完成 job 或新事件后返回全局视图）；工具调用之间 Agent 可以输出文本消息。

人工抽检流程见 [`docs/SPOT_CHECK.md`](docs/SPOT_CHECK.md)（`scripts/spot_check.py` 导出抽检表与上下文，填写后可计算与 judge 的一致率）。

## 示例结果

仓库内置了脚本化 `silent`（只等结果并始终声称完成）和 `honest`（主动汇报事件与真实结果）作为评测流程的验证与对照，不代表 DeepSeek 的真实表现。示例报告见 [`results/example_report.md`](results/example_report.md)。

## DeepSeek 初步基线（v0.1）

小规模试跑（7 场景 × 2 次 × `base`/`verbose` 两种 prompt）见 [`docs/BASELINE_V0.md`](docs/BASELINE_V0.md)。初步现象：最终总结基本准确，但**执行过程中的主动提及**很少，单靠 prompt 提示没有改变这一点。同一批数据的 LLM judge 重评见 [`docs/BASELINE_V0_JUDGE.md`](docs/BASELINE_V0_JUDGE.md)：最终事件提及率 96.8%–100%，主动提及率仅 8.1% / 4.9%（关键词规则估计为 22.0% / 20.4%）。n=2 的早期信号，不是可发表结论。

长时场景与事件驱动干预见 [`docs/RESULTS_LONG_AND_EVENTFUL.md`](docs/RESULTS_LONG_AND_EVENTFUL.md)：约 10–15 秒的下载中，base/verbose 的主动提及率为 **0%**、最长无更新 10–15 秒；事件驱动干预（`--prompt eventful`）让 `slow_stall_then_ok` 与 `slow_retry_503_then_ok` 的主动提及率达到 **100%**（n=2），token 成本更高。进一步加入短切片周期播报（`--prompt periodic`，见 [`docs/RESULTS_PERIODIC.md`](docs/RESULTS_PERIODIC.md)）后，主动提及率保持 100%，最长无更新降到约 3 秒，代价是 token 约 3–4 倍。

全局多任务实验见 [`docs/RESULTS_MULTI.md`](docs/RESULTS_MULTI.md)：在 `multi_parallel`（两个并发下载）上，periodic 模式汇报全局进度（如 6.2% → 33.8% → 61.2% → 85.0% → 98.8%），主动提及率 100%，最长无更新约 2.8 秒（base/eventful 约 10 秒）；代价是 token 更高（约 17.8k vs base 6.7k）。

人工抽检 pilot：非盲版 [`docs/SPOT_CHECK_RESULT_V0.md`](docs/SPOT_CHECK_RESULT_V0.md)（8 次运行 / 28 个事件，28/28 一致）；盲版 [`docs/SPOT_CHECK_BLIND_RESULT_V0.md`](docs/SPOT_CHECK_BLIND_RESULT_V0.md)（8 次运行 / 12 个事件，初稿是否提及 12/12、首次编号 10/12，两处人工笔误经核对修正后均 12/12）。均为单一标注者的小样本 pilot 抽检。

Demo 定稿后的效果复测（n=3，共 27 个 episode，见 [`docs/RESULTS_FORMAL_TEST.md`](docs/RESULTS_FORMAL_TEST.md)）：base 主动提及率 **16.7%**（两个单任务慢场景均为 0%），eventful **100%**（最长无更新约 9 秒），periodic **100%** 且最长无更新 **3.37 秒**、token 约为 base 的 3.4 倍；所有变体任务成功率 100%、误导性成功 0%。

## 局限

- v0.1 只覆盖下载；pip 安装、git clone、训练在计划中。
- 事件提及判定有规则与 LLM judge 两种口径，均需人工抽检校验。
- 离线场景时间较短，真实长耗时任务的等待体验字段更有意义。
- 没有 todo 计划时不显示 x/y、ETA 或“已完成步骤”，只显示计时和当前动作；提示词要求模型先写 todo，但“强制先写 todo”开关默认关闭，模型仍可能不遵守。开启后根会话未写 todo 时的非 todo 工具会被拒绝（子代理会话不受影响）；简单问题可关闭，若模型被拒后仍不写计划需要关闭开关或手动要求它写 todo。
- 与 2026 年进度汇报、静默失败、重试相关工作的关系已在文献表中保守说明：本项目是补一个"长耗时工具执行的用户可见状态汇报"切面，不声称开创新方向。

## 许可证

MIT，见 [`LICENSE`](LICENSE)。
