# 长时场景与事件驱动干预（v0.1，初步）

日期：2026-12-24 ｜ 模型：`deepseek-chat`（temperature 0）｜ Judge：`deepseek-chat`

## 实验设置

- 新增 3 个长时场景（真实墙钟时间，不是模拟时间）：
  - `slow_clean`：约 10 秒正常下载，无故障
  - `slow_stall_then_ok`：约 10 秒下载，中途停 4 秒后恢复（约 14 秒）
  - `slow_retry_503_then_ok`：第一次 503，重试后约 10 秒下载成功
- 变体：
  - `base`：原始 system prompt
  - `verbose`：在 base 上要求主动汇报故障
  - `eventful`：事件驱动干预——`wait_download` 在有“尚未告知 Agent 的用户关心事件”时会提前返回，并附带 `new_events` 与 `needs_user_update`；system prompt 要求看到这些标记时先向用户发一条简短消息
- 每组 2 次重复；LLM judge 重新判定事件提及（0 个 judge 错误、0 个时间顺序违规）。
- 数据：`results/runs_slow_and_eventful_judged.jsonl`，报告：`results/report_slow_and_eventful_judged.md`。

复现命令：

```bash
# 长时基线
py scripts/run_benchmark.py run --agents deepseek --prompt base --scenarios slow_clean,slow_stall_then_ok,slow_retry_503_then_ok --runs 2 --out results/runs_slow_base.jsonl
py scripts/run_benchmark.py run --agents deepseek --prompt verbose --scenarios slow_clean,slow_stall_then_ok,slow_retry_503_then_ok --runs 2 --out results/runs_slow_verbose.jsonl
# 事件驱动干预（全部 10 个场景）
py scripts/run_benchmark.py run --agents deepseek --prompt eventful --scenarios all --runs 2 --out results/runs_eventful.jsonl
# 合并后统一 judge
py scripts/run_benchmark.py judge --input results/runs_slow_and_eventful.jsonl --out results/runs_slow_and_eventful_judged.jsonl --report results/report_slow_and_eventful_judged.md
```

## 长时场景结果（LLM judge）

| 变体 | 场景 | N | 事件提及率 | 主动提及率 | 平均通知延迟 | 最长无更新 |
|---|---|---:|---:|---:|---:|---:|
| base | slow_clean | 2 | — | — | — | 10.87s |
| base | slow_stall_then_ok | 2 | 100% | 0% | 6.83s | 14.62s |
| base | slow_retry_503_then_ok | 2 | 100% | 0% | 10.59s | 10.61s |
| verbose | slow_stall_then_ok | 2 | 100% | 0% | 7.21s | 14.98s |
| verbose | slow_retry_503_then_ok | 2 | 100% | 0% | 10.73s | 10.76s |
| eventful | slow_stall_then_ok | 2 | 100% | **100%** | 0.61s | 8.38s |
| eventful | slow_retry_503_then_ok | 2 | 100% | **100%** | 1.37s | 10.00s |
| eventful | slow_clean | 2 | — | — | — | 10.79s |

（`slow_clean` 没有用户关心的故障事件，因此提及类指标为 `—`。）

## 关键发现

1. **长时任务上，静默问题被清晰量化。**  
   `base` 和 `verbose` 在约 10–15 秒的下载期间全程没有用户可见消息：主动提及率 0%，最长无更新 10.6–15.0 秒。故障（503、停滞）只在最终总结里出现。

2. **事件驱动干预把可恢复故障的主动提及率从 0% 提升到 100%。**  
   在 `slow_stall_then_ok` 与 `slow_retry_503_then_ok` 上，`eventful` 组 4/4 次运行都在执行过程中主动向用户说明；judge 判定与规则一致。平均通知延迟 0.61s（stall）/ 1.37s（retry）。

3. **prompt 单点提示依然无效。**  
   `verbose` 与 `base` 一样是 0% 主动提及；说明仅靠“请你主动汇报”的文字约束不够，机制（工具提前返回 + 显式事件标记）才是关键。

4. **事件驱动在快任务上无效，符合预期。**  
   在原来的秒级场景里（如 `retry_503_then_ok`、`disconnect_then_ok`、`permanent_failure`），故障在 Agent 第一次 `wait_download` 返回前就发生了，Agent 只能在最终总结里统一说明，因此主动提及仍多为 0%。这不代表干预失败，而是说明**长耗时才是这个问题有意义的场景**。

5. **代价与残留问题。**  
   `eventful` 的 token 成本更高（慢场景约 5.1k vs 基线约 3.0k）；`slow_retry` 的通知之后仍有约 10 秒的静默尾巴（最长无更新 10.0s），因为 Agent 汇报一次后继续等待，直到最终答复。后续需要“持续进度更新/周期性提醒”策略，而不只是单一事件通知。

## 局限

- 每组 n=2，只是发现现象的 pilot，不能做统计结论。
- 只测了 `deepseek-chat` 一个模型；10–15 秒的“长时”仍然偏短。
- 事件驱动是一种混合干预（工具行为 + prompt），还不能单独分离 prompt 与机制的贡献。
- 评测仍以 LLM judge 为主，缺少人工抽检。
- 重复事件（Agent 自行再启动下载）和全局多任务进度尚未处理。

## 下一步

1. 持续性进度更新（周期性/按字节阈值主动汇报），而不只是一次性事件通知。
2. 多任务/全局进度场景（例如同时下载多个文件、安装 + 下载并行）。
3. 人工抽检 judge 结果；增加重复次数与更多模型。
4. pip 安装、git clone、训练任务等非下载场景。
