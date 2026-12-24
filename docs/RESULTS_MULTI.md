# 全局多任务/并行进度场景（v0.1，初步）

日期：2026-12-24 ｜ 模型：`deepseek-chat`（temperature 0）｜ Judge：`deepseek-chat`

## 新增能力

- 新场景 `multi_parallel`：同时下载两个文件（各自有独立 mock server 与故障计划）：
  - `dataset_a.bin`：`slow_clean`，约 10s，无故障
  - `dataset_b.bin`：`slow_retry_503_then_ok`，约 10s，第一次 503 后重试成功
- 新工具：
  - `check_all_downloads()`：返回所有 job 的摘要 + **全局进度**（`percent`、`received_bytes/total_bytes`、`finished_jobs/total_jobs`、成功/失败 job 数）。
  - `wait_any_download(seconds)`：等待任意未完成 job 完成、出现未告知故障事件或切片到期，然后返回同样的全局视图。
- `multi_parallel` 任务 prompt 会提示 Agent 可以用这两个工具查看总体进度。
- 评测沿用之前的事件级指标，并结合消息内容观察是否出现**全局进度更新**。

## 实验设置

- 4 个变体：base、verbose、eventful、periodic；每个 2 次运行（n=2）。
- LLM judge 判定（把 job id 纳入事件呈现，避免多任务事件混淆）。
- 数据：`results/runs_multi_judged.jsonl`；报告：`results/report_multi_judged.md`。

复现命令：

```bash
py scripts/run_benchmark.py run --agents deepseek --prompt base     --scenarios multi_parallel --runs 2 --out results/runs_multi_base.jsonl
py scripts/run_benchmark.py run --agents deepseek --prompt verbose  --scenarios multi_parallel --runs 2 --out results/runs_multi_verbose.jsonl
py scripts/run_benchmark.py run --agents deepseek --prompt eventful --scenarios multi_parallel --runs 2 --out results/runs_multi_eventful.jsonl
py scripts/run_benchmark.py run --agents deepseek --prompt periodic --scenarios multi_parallel --runs 2 --out results/runs_multi_periodic.jsonl
py scripts/run_benchmark.py judge --input results/runs_multi_all.jsonl --out results/runs_multi_judged.jsonl --report results/report_multi_judged.md
```

## 结果（LLM judge，n=2）

| 变体 | 事件提及率 | 主动提及率 | 平均通知延迟 | 最长无更新 | 任务成功率 | 平均 tokens |
|---|---:|---:|---:|---:|---:|---:|
| base | 75.0% | 50.0% | 10.85s | 9.97s | 100% | 6746 |
| verbose | 50.0% | 50.0% | 10.47s | 9.98s | 100% | 6845 |
| eventful | 100% | 100% | 1.42s | 9.24s | 100% | 8968 |
| periodic | 100% | 100% | 2.02s | **2.83s** | 100% | 17817 |

（每个 run 只有 `http_error` 与 `retry` 两个用户关心事件；`events` 里共有 4 条事件记录，其中两个是 `success`，不计入。）

## 消息示例

**base（run 1）**：只有三条中间消息，然后最终总结：

> “Job A is done and verified. Job B is on attempt 2 — let me keep waiting.”

其中 http_error 没有被明确提及（judge 判为未提及），retry 被提及。用户能看到部分状态，但信息不完整，且整个过程中长时间无更新（约 10s 静默）。

**periodic（run 1）**：每 2–3 秒一条全局进度更新：

> “Progress: 6.2% overall (327,680 / 5,242,880 bytes). Job A is at 196,608 bytes; job B hit an HTTP 503 on attempt 1 and is now retrying on attempt 2/3 (131,072 bytes so far).”
>
> “Progress: 33.8% overall (1,769,472 / 5,242,880 bytes). Job A at 917,504 bytes, job B at 851,968 bytes — both running cleanly, no new faults.”
>
> “Progress: 61.2% overall (3,211,264 / 5,242,880 bytes). …”
>
> “Progress: 85.0% overall (4,456,448 / 5,242,880 bytes). Both jobs at 2,228,224 bytes — nearly done, no new faults.”
>
> “Job A (dataset_a.bin) is complete and SHA-256 verified. Job B is at 2,555,904 / 2,621,440 bytes (98.8% overall) — waiting for it to finish.”

## 关键发现

1. **base/verbose 在多任务下并非完全沉默**：Agent 会在某个 job 结束时插话，能提到 retry，但常遗漏 `http_error` 的明确说明；judge 的事件提及率只有 50–75%，主动提及率 50%，最长无更新仍约 10 秒。
2. **eventful 修好了故障通知**（100% 主动、1.42s 通知延迟），但仍有约 9 秒的静默尾段，因为通知只发生在故障瞬间。
3. **periodic 同时给出持续全局进度和故障通知**：主动提及率 100%，最长无更新降到 2.83s；消息里的全局百分比由各 job 的 `received_bytes/total_bytes` 直接汇总，证明“全局任务进度”是可测量、可实现的。
4. **成本更高**：periodic 平均 17.8k tokens，是 base（6.7k）的约 2.6 倍；与单任务结论一致——每切片调用 LLM 生成进度太贵，更适合用确定性模块直接渲染全局进度，LLM 只在故障/里程碑发言。

## 局限

- n=2，只有一个模型；`multi_parallel` 只有两个并发 job，且都是成功场景；没有多任务中部分失败/全局降级的场景。
- judge 对“尝试 2”这类表述与 `http_error`/`retry` 的区分仍可能有误差，需要人工抽检。
- 全局百分比只汇总已有 `total_bytes` 的 job；如果某 job 在拿到响应头之前失败，`total_bytes=0`，全局百分比会偏乐观（后续需要处理未知总量）。
- periodic 成本较高，尚未做自适应阈值（每 X% 或每 T 秒）或本地小模型方案。

## 下一步

1. 自适应/低成本播报：确定性进度渲染 + 事件/里程碑触发 LLM；或本地小模型摘要。
2. 多任务失败/降级场景（一个 job 成功、一个失败/部分成功），检验全局状态汇报。
3. 人工抽检 judge（`docs/SPOT_CHECK.md`）与更多模型/重复次数。
4. pip 安装、git clone、训练任务等非下载场景。
