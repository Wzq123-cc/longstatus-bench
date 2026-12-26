# 相关项目对比：DSH 生态中的任务进度类插件

检索日期：2026-12-24
检索来源：npm registry 搜索与各包 README/元数据（关键词 `dsh task progress`、`dsh-plugin monitor progress`、`dsh longstatus`、`deepseek harness plugin monitor` 等）。
对比范围：只阅读了各包在 npm 上的说明与元数据，**没有逐一读源码，也没有在干净 DSH 上逐个实机对比**；DSH 插件市场里可能还有本表未覆盖的条目。因此本表用于“诚实定位”，不是穷尽列表。

## 1. 对比总表

| 插件 | 版本 / 首次发布 | 展示形态 | 进度来源 / 触发方式 | 主要侧重 | 与 `dsh-longstatus-monitor` 的关系 |
|---|---|---|---|---|---|
| [dsh-task-progress](https://www.npmjs.com/package/dsh-task-progress) | 0.3.0 / 2026-09-20 | 悬浮窗 + 右侧栏「任务进度」tab | 长任务脚本把结构化进度写入 per-session 目录 | 长任务实时进度通道 | 需要任务侧主动上报；LongStatus 自动监听会话事件，不需要专用上报协议 |
| [@deepslacker/dsh-task-progress](https://www.npmjs.com/package/@deepslacker/dsh-task-progress) | 0.10.2 / 2026-11-17（12-15 更新） | 进度条、语义节点、右侧四视图 | 真实 DSH 事件步骤 + todo 证据账本；区分已验证/估计进度 | 当前轮次“做到哪一步、凭什么” | **重叠最多**：同样使用 todo 与真实事件；LongStatus 的差异在自动浮窗/面板、通用工具告警、可选强制 todo 门禁、下载工具与配套 benchmark |
| [dsh-task-progress-bar](https://www.npmjs.com/package/dsh-task-progress-bar) | 1.0.0 / 2026-11-17 | 输入框上方单行进度条 + 可展开详情 | Agent 自己的计划、当前阶段、耗时 | 轻量、低打扰的进度条 | 展示形态与计划驱动思路相近；无强制门禁、无下载工具与评测 |
| [dsh-task-progress-tab](https://www.npmjs.com/package/dsh-task-progress-tab) | 0.1.0 / 2026-11-08 | 会话右侧 tab | 会话任务列表 | 已完成项按完成顺序展示 | 侧重“会话内任务清单视图”，与浮窗/全屏面板互补而非同一形态 |
| [dsh-progress-union](https://www.npmjs.com/package/dsh-progress-union) | 0.26.52 / 2026-11-26 | 进度板 + widget 时间/ETA | fork/合并 `dsh-progress-board` 与 `dsh-progress-widget`；向压缩插件暴露进度锚点 | 进度板槽位与时间/ETA 引擎的工程整合 | 工程整合型方案；LongStatus 是独立插件 + 评测基准 |
| **[dsh-longstatus-monitor](https://www.npmjs.com/package/dsh-longstatus-monitor)**（本项目） | 0.9.0 / 2026-12-24 | 右下角折叠浮窗 + 全屏面板 + toast + 事件时间线 | **自动监听** profile 内所有会话的 `turn/step/工具调用/todo/错误` 事件，无需 agent 调用专用工具 | 任务状态可见性：进度诚实、异常主动告知、可选门禁与下载增强、可复现评测 | — |

## 2. LongStatus 的差异点（可如实主张的部分）

1. **自动监听，不依赖专用上报协议**：插件作为 host 插件监听所有项目/会话事件；安装启用即生效，不需要 agent 说“用 longstatus”，也不需要脚本写进度文件。
2. **进度诚实约束**：有 todo 计划时才显示真实 `x/y`、当前子任务；没有 todo 时不编造 x/y，大数字显示 `—`，只保留本轮计时与当前工具动作。百分比来自真实 todo 事件，而不是模型自述。v0.10.0 的 ETA 改用已完成子任务的中位数，并在后续快任务出现后剔除“首个明显偏长”的准备型异常值；缺少历史时回退到工具耗时或 30s/项粗估，界面明确标“粗估”。每个进行中/待办子任务也显示粗估时间，完成项显示实际用时；超出粗估时按实际耗时自动重估并刷新剩余时间。
3. **通用工具告警，不止下载**：对任意工具调用启发式检测失败、长时间无结果（默认 15 秒，可配置）和“失败后同工具同参数再次调用”的重试；触发 toast、浮窗圆点变色、面板告警、事件时间线，并在恢复时提示。耗时 ≥10 秒的工具成功完成也有绿色正向反馈。
4. **可选硬门禁**：`强制 todo 计划`（默认关闭，持久化到 `~/.dsh/longstatus/settings.json`）。开启后只拦截“根会话未写 todo 计划”的情况：除 `todo_write` 外的工具调用会被 `ctx.tools.guard` 拒绝，补写计划后放行；子代理会话不拦截。长任务拆分和进展播报只作提示，不会因超长或未播报再拒绝工具调用，避免额外往返拖长任务。
5. **可选下载工具**（`longstatus_*`）：真实字节进度/速度/ETA、自动重试、停滞检测、headers、持久化 cookies、HTTP(S)/SOCKS5 代理与环境变量代理、Range 续传（`If-Range`）、同 destination 并发锁、SHA-256 校验。
6. **长任务反馈、自动重估与阶段进度（v0.10.0）**：长任务按运行时间/工具调用数触发提示，但不再拦截下一次工具调用；拆分只在“不增加工具往返、不打断当前步骤”的自然检查点建议。系统提示要求长任务/失败/重试前后用文字播报正在做什么、问题、下一步方法以及“已通过什么方法恢复、接下来继续什么”，播报同样只是建议，不额外插入工具轮次。阶段或 todo 超过粗估后自动按实际耗时重新估算，细阶段条与粗 todo 条都显示粗估剩余时间，并有一行图例区分“阶段时间（黄正常/红重估）”和“todo 总进度”；浮标支持鼠标拖动并持久化位置。模型处理期间通过 DSH `agent/assistant-stream` 显示已用时间、流式字符/片段计数和阶段粗估，并用独立的阶段时间条代替无意义的 indeterminate 进度条。
7. **配套评测**：LongStatusBench 提供本地故障注入、真值事件时间戳、用户可见消息指标（事件提及率、主动提及率、通知延迟、最长无更新、误导性成功、任务成功率、token）及 n=3 插件干预实验（`plugin_notify` / `ui_only` / `hybrid`），结果与局限一并入库。

## 3. 诚实的定位

- “任务进度浮窗 / 进度条 / todo x/y / ETA / 右侧进度视图”在 2026 年 9–11 月已有多个 DSH 插件实现，本项目**不声称“首个”“唯一”或“无人做过”**。
- 可以主张的是几个切面的组合与可复现证据：**自动会话事件监听 + 进度诚实约束 + 通用工具异常主动告知 + 可选强制 todo 门禁 + 下载增强 + 受控评测和插件干预实验**。
- 其中 “todo 证据” 与 `@deepslacker/dsh-task-progress` 有重叠；“自动进度展示” 与其他人有重叠。写简历/复试材料时应主动引用上述工作，把新意落在问题定义、机制组合、对照实验和局限披露上。

## 4. 相关插件评测结果摘要

LongStatusBench 的 n=3 LLM judge 结果（详见 [`RESULTS_FORMAL_TEST.md`](RESULTS_FORMAL_TEST.md) 与 [`RESULTS_PLUGIN_INTERVENTION.md`](RESULTS_PLUGIN_INTERVENTION.md)）：

- `base` 主动提及率 16.7%、最长无更新 11.84 秒、约 4.6k tokens；
- `eventful` 主动提及率 100%、最长无更新 8.96 秒、约 7.3k tokens；
- `periodic` 主动提及率 100%、最长无更新 3.37 秒、约 15.9k tokens；
- 确定性插件 `ui_only` 在约 4.6k LLM tokens 下把构造的最长无更新压到 2.00 秒，事件/主动提及率 100%；`hybrid` 约 7.3k tokens、1.00 秒通知延迟/2.00 秒无更新；所有组任务成功率 100%、误导性成功 0%。

> 提醒：插件消息时间戳按真值事件构造（故障通知 +0.05 秒、周期 UI 每 2 秒），上述 0.05 秒/2.00 秒是构造值，不是 DSH 页面实测延迟；n=3、单模型，对照批次并非同批混跑；详见各结果文档的“局限”。

## 5. 检索与复核说明

- 上表版本、发布日期、描述来自 npm registry（2026-12-24 查询）；后续版本可能变化。
- 未逐一验证各插件在最新 DSH 版本上的兼容性，也未比较其内部实现质量。
- 若发现同类条目，欢迎在仓库 issue 补充，我们会更新本表。
