# 相关文献与检索记录

检索日期：2026-12-24
检索工具/来源：arXiv API（标题/摘要查询）、GitHub 仓库搜索、Semantic Scholar（部分限流）、OpenAlex（受限免费额度）、直接抓取仓库 README。
未完成/受限：网页搜索接口返回 401；DBLP 返回反爬虫页面。因此本表**不是穷尽综述**，开题前需用 Google Scholar / Connected Papers / DBLP 补查。
DSH 插件生态中的同类工程实现（非论文）对比见 [`RELATED_WORK.md`](RELATED_WORK.md)。

## 1. 进度汇报 / 预测

| 工作 | 年份 | 关注点 | 与本项目关系 |
|---|---|---|---|
| [The Unreliable Progress Bar](https://arxiv.org/abs/2609.08589) | 2026 | LLM Agent 各阶段自我汇报进度的可靠性；τ²-bench + StageIF | 最接近"进度汇报评测"；本项目补工具事件与时间维度 |
| [Real-Time Progress Prediction in Reasoning LMs](https://arxiv.org/abs/2506.23274) | 2025 | 推理过程内部进度的线性探针/微调预测 | 研究对象是推理 CoT，不是外部工具执行 |
| [ProSPECT](https://arxiv.org/abs/2612.12854) | 2026 | 任务语义进度跟踪、错误传播控制、ProSPECT-Diag | 关注语义进度与执行可靠性，不是用户可见汇报 |
| [Agent Progress Honesty Benchmark](https://github.com/simin-yuan/agent-progress-honesty) | 2026 | 进度汇报夸大、置信度校准、被追问后改口 | 研究诚实性，不涉及长耗时下载事件 |

## 2. 静默失败 / 重试 / 故障注入

| 工作 | 年份 | 关注点 | 与本项目关系 |
|---|---|---|---|
| [When Tools Fail, Agents Fabricate](https://arxiv.org/abs/2611.28341) | 2026 | RetryRealistic：8 工具、9 故障、30 任务、2100 次运行；恢复正确率与捏造 | 最接近的测试床；本项目延伸到长耗时 I/O 的用户可见状态 |
| [RetryBench](https://arxiv.org/abs/2610.15884) | 2026 | 重试许可 vs 恢复结果 | 关注重试决策，不是用户通知 |
| [Retry Safety in LLM Agents](https://arxiv.org/abs/2612.22975) | 2026 | SafeRetry-Bench：幂等键、记录查询、错误信息 | 关注副作用安全 |
| [Same Error, Different Recovery](https://arxiv.org/abs/2611.11581) | 2026 | 错误呈现方式对重试/修正/停止并告知用户的影响 | 包含"告知用户"动作，但未测长耗时任务中的通知时间 |
| [Silent Failures in Tool-Using LLM Agents](https://arxiv.org/abs/2612.26750) | 2026 | 搜索工具失败时 Agent 行为，6 条件 150 问题 | 搜索工具而非本地长耗时任务 |
| [Silent Failures in Agent-Tool Interaction](https://arxiv.org/abs/2609.26836) | 2026 | ToolUniverse 包装/API 层静默失败审计 | 工具审计，不是进度汇报 |
| [AgentCheck](https://arxiv.org/abs/2607.11098) | 2026 | MCP 故障注入工作台，12 类故障 | 开发者侧 reproduce-intervene；不是用户可见性 |
| [Tools Fail: Detecting Silent Errors in Faulty Tools](https://arxiv.org/abs/2406.19228) | 2024 | 故障工具静默错误检测 | 早期基础工作 |
| [Detecting Silent Failures in Multi-Agentic AI Trajectories](https://arxiv.org/abs/2511.04032) | 2025 | 轨迹异常检测数据集与基准 | 多 Agent 轨迹，不是用户汇报 |
| [ArrivalBench](https://arxiv.org/abs/2610.02363) | 2026 | 迟到/重复/乱序/重试投递下的数据管道正确性 | 与重试/投递相关，不涉及用户通知 |
| [Checking Retry Transparency in Agent Tools](https://arxiv.org/abs/2611.23307) | 2026 | 工具重试的原子性与恢复保证检查 | "transparency"指幂等语义，非用户通知 |
| [Done Is Not Correct](https://arxiv.org/abs/2611.10063) | 2026 | CAD 任务的静默失败与自验证校准 | 领域不同 |
| [When Passing Tests Hides Vulnerabilities](https://arxiv.org/abs/2609.10548) | 2026 | 修复 Agent 的静默失败 | 领域不同 |

## 3. 可观测性基础设施

| 工作 | 年份 | 关注点 |
|---|---|---|
| [AgentOps: Enabling Observability of LLM Agents](https://arxiv.org/abs/2411.05285) | 2024 | Agent 生命周期可观测性分类；开发者侧 tracing |

## 4. 本轮检索的保守结论

- "进度汇报评测"与"静默失败/重试"都已是 2026 年非常活跃的方向，**不是蓝海**。
- 本项目可以占位的窄切面：**长耗时本地 I/O 工具执行中，用户可见状态事件（失败/停滞/重试/校验失败/最终失败）的主动汇报与通知延迟评测**。
- 表述必须保守：基于已有工作补切面，不声称绝对空白；开题前补系统检索并阅读核心论文的 related work。
