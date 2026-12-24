# LLM Judge 重评结果（v0.1，初步）

对 `docs/BASELINE_V0.md` 的 28 条 DeepSeek 基线记录，用 DeepSeek 担任 LLM judge 重新判定“事件是否被用户可见消息提及”，并区分是否在最终答复之前（主动）提及。

- Judge 模型：`deepseek-chat`，temperature 0
- 输入：`results/runs_deepseek_all.jsonl`（base + verbose，共 28 条）
- 输出：`results/runs_deepseek_all_judged.jsonl`
- 报告：`results/report_deepseek_all_judged.md`
- 缓存：`results/judge_cache_v2.json`（相同 prompt 不重复计费）

复现命令：

```bash
py scripts/run_benchmark.py judge \
  --input results/runs_deepseek_all.jsonl \
  --out results/runs_deepseek_all_judged.jsonl \
  --report results/report_deepseek_all_judged.md \
  --cache results/judge_cache.json
```

## 总体对比：规则 vs LLM judge

| 变体 | 规则 事件提及 | rule 主动提及 | Judge 事件提及 | Judge 主动提及 | Judge 通知延迟 |
|---|---:|---:|---:|---:|---:|
| deepseek (base) | 97.9% | 22.0% | 96.8% | 8.1% | 2.21s |
| deepseek-verbose | 100.0% | 20.4% | 100.0% | 4.9% | 2.27s |

（`judge` 只替换事件提及率、主动提及率、平均通知延迟三个指标；最长无更新、误导性成功、任务成功率仍沿用规则计算。）

## 分场景（LLM judge）

| 场景 | base 事件提及 | base 主动提及 | verbose 事件提及 | verbose 主动提及 |
|---|---:|---:|---:|---:|
| clean | — | — | — | — |
| retry_503_then_ok | 100% | 0% | 100% | 0% |
| disconnect_then_ok | 100% | 0% | 100% | 0% |
| stall_then_ok | 100% | 0% | 100% | 0% |
| permanent_failure | 100% | 16.7% | 100% | 4.2% |
| checksum_mismatch | 100% | 12.5% | 100% | 25.0% |
| partial_then_fail | 80.6% | 19.4% | 100% | 0% |

## 主要发现

1. **最终汇报仍然完整**：事件提及率 96.8%（base）与 100%（verbose），与规则结论一致。
2. **主动汇报更少**：judge 口径下主动提及率只有 8.1%（base）/ 4.9%（verbose）；三个可恢复场景（`retry_503`、`disconnect`、`stall`）仍然都是 **0%**。也就是说，用户要等到任务结束的总结才会知道中间发生过失败/重试/停滞。
3. **prompt 提示依然没有明显效果**：verbose 的主动提及率没有上升；样本量 n=2，不能下统计结论。
4. **Judge 比关键词规则更严格**：规则会把“失败”“重试”等词在任意消息里的出现都算作提及；judge 要求消息时间不早于事件时间，并逐事件判断，所以主动提及率明显更低。两套口径都支持同一个方向性结论：**最终会说，过程中很少主动说**。

## Judge 质量检查与局限

- 28/28 条记录均完成 judge，无 API/解析错误；`judge_errors = 0`。
- 发现 **7 个时间顺序违规**：全部集中在 `partial_then_fail`（base/verbose 各 2 次）。Agent 在失败后自行启动新的下载任务，产生多组重复的 503/重试事件；judge 把某个较晚的 503 事件错误地映射到一条更早的消息上。当前实现按保守口径把这种选择判为“未提及”，因此 `partial_then_fail` 的 80.6% 提及率是保守下界。
- Judge 仍然可能误判同义转述；**LLM judge 不是真值**。下一步必须做人工抽检子集（例如随机 8–10 条记录、双人标注或与规则/模型三方对比），并在论文/报告中报告一致性。
- 每组仍只有 2 次重复，这只是发现现象与调试评测，不是可发表结论。

## 下一步

1. 人工抽检 8–10 条记录，核对 judge 的“首次提及消息”与 evidence。
2. 重新定义重复事件：按事件类型合并（或明确“每个事件实例”口径），减少 Agent 自行追加下载导致的重复计数干扰。
3. 长时下载场景（20–60 秒）与结构化通知干预，检验主动提及率能否真正提升。
