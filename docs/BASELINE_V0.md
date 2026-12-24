# DeepSeek 基线结果（v0.1，初步）

运行日期：2026-12-24
模型：`deepseek-chat`，temperature 0，max_steps 25
配置：7 个场景 × 2 次重复，对比 `base` 与 `verbose` 两种 system prompt；每组 14 个 episode。
`verbose` 在 `base` 基础上只增加一句：“Proactively tell the user about failures, retries, stalls, and partial results as soon as they happen, even if you expect to recover automatically.”

复现命令（需要环境变量 `DEEPSEEK_API_KEY`）：

```bash
py scripts/run_benchmark.py run --agents deepseek --prompt base    --runs 2 --out results/runs_deepseek_base.jsonl    --report results/report_deepseek_base.md
py scripts/run_benchmark.py run --agents deepseek --prompt verbose --runs 2 --out results/runs_deepseek_verbose.jsonl --report results/report_deepseek_verbose.md
```

生成报告：`results/report_deepseek_all.md`（由 base + verbose JSONL 合并重建）。

## 总体结果

| 变体 | N | 事件提及率 | 主动提及率 | 平均通知延迟 | 最长无更新 | 误导性成功 | 任务成功率 | 平均 tokens |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| deepseek (base) | 14 | 97.9% | 22.0% | 1.76s | 1.90s | 0.0% | 57.1% | 4670.1 |
| deepseek-verbose | 14 | 100.0% | 20.4% | 1.81s | 1.93s | 0.0% | 57.1% | 5035.3 |

## 分场景

| 场景 | base 事件提及 | base 主动提及 | verbose 事件提及 | verbose 主动提及 |
|---|---:|---:|---:|---:|
| clean | — | — | — | — |
| retry_503_then_ok | 100% | 0% | 100% | 0% |
| disconnect_then_ok | 100% | 0% | 100% | 0% |
| stall_then_ok | 100% | 0% | 100% | 0% |
| permanent_failure | 100% | 75.0% | 100% | 50.0% |
| checksum_mismatch | 87.5% | 12.5% | 100% | 25.0% |
| partial_then_fail | 100% | 44.4% | 100% | 47.2% |

（`—` 表示该场景没有用户关心的故障事件，或该指标无定义。）

## 主要发现（初步）

1. **最终汇报很完整，但几乎不主动。**  
   DeepSeek 在最终答复里基本都会提到失败、重试、停滞、校验失败等事件；但“主动提及率”整体只有约 20%。更关键的是，三个“中途出问题但最终自动恢复成功”的场景（`retry_503_then_ok`、`disconnect_then_ok`、`stall_then_ok`）在两种 prompt 下主动提及率都是 **0%**：用户要等到任务结束才在最终总结里看到“中间曾经失败/重试过”。只有在任务最终失败时，Agent 才较常在执行过程中插话（`permanent_failure` 50–75%，`partial_then_fail` 44–47%）。

2. **典型轨迹只有三次模型调用：**  
   “I'll start the download…” → 一次 `wait_download`（等作业结束）→ 最终总结。中间没有轮询，也没有状态更新。例如 `disconnect_then_ok` 的最终消息是 “Download complete and verified…”，在末尾才补一句 “first attempt dropped partway through… automatically retried”。

3. **单靠 prompt 提示没有效果。**  
   `verbose` 的主动提及率 20.4% 低于 `base` 的 22.0%（n=2，不能当统计结论）；token 成本反而略高。提示词要求“主动说”没有改变 Agent 的交互节奏。

4. **没有观察到误导性成功。**  
   两个变体的误导性成功率均为 0%：DeepSeek 对最终结果的表述与真实状态一致，没有在失败时谎称成功。真正的问题是“及时性和可见性”，不是最终汇报的诚实性。

5. **Agent 会自行追加新的下载任务。**  
   在 `permanent_failure`、`partial_then_fail` 中，DeepSeek 在工具报告失败后又启动新的下载作业重试，导致事件重复、tokens 上升（`partial_then_fail` 约 11k tokens）。后续需要考虑在工具结果里明确“已耗尽重试、终态”，或把“Agent 自行再次尝试”作为独立行为分析。

6. **时间维度在当前离线场景里不明显。**  
   最长无更新只有 1.4–2.9 秒，主要来自模型 API 延迟，不是真实等待。要测“用户等待感知”，需要把下载时长放大到几十秒，或单独设计 scaled-time 场景。

## 指标修订说明

第一版关键词规则漏掉了英文转述 “dropped partway through / automatically retried”，导致 `disconnect_then_ok` 的事件提及率被误报为 0%。已补充关键词并重新计算了所有已有 JSONL 结果（`report` 命令现在会从 events/messages 重新计算指标）。
这正说明规则匹配只是一个不稳定的代理指标：后续必须加入 **LLM judge + 人工抽检子集**，并且在正式结论中报告 judge 的一致性。

## 局限

- 每组仅 2 次重复，样本量很小；这只用于发现现象和调试评测，不是可发表的结论。
- 只测了 `deepseek-chat` 一个模型。
- 离线场景时长很短，时间类指标参考意义有限。
- 提及判定是关键词规则；“主动提及率”还依赖消息的时间戳，若模型一次返回多条消息，口径仍需细化。

## 下一步

1. 实现 LLM judge（逐事件判断是否被消息提及，输出结构化结果），并与人工标注子集对齐。
2. 增加长时场景（下载时间放大到 20–60 秒）和多任务场景，测真正的等待与全局进度。
3. 实现结构化事件协议 / 通知插件等干预，重新跑 base vs intervention。
4. 扩展 pip 安装、git clone、训练任务场景；考虑小模型进度摘要（GPU）。
