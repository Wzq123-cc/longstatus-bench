# 持续进度更新（periodic）结果（v0.1，初步）

日期：2026-12-24 ｜ 模型：`deepseek-chat`（temperature 0）｜ Judge：`deepseek-chat`

## 干预设计

`--prompt periodic` 在 `eventful` 的基础上增加“周期性进度更新”：

- `wait_download` 每次调用最多等待约 2 秒（`max_wait_slice=2.0`），到期或出现新故障事件就返回；
- system prompt 要求 Agent 每次 `wait_download` 返回后先发一条简短进度消息（已下载字节/总量或百分比、状态、故障事件），再继续等待；
- 仍保留 `new_events` / `needs_user_update` 事件驱动标记。

目标：检验能否消除 `eventful` 在通知后的沉默尾段。

## 实验设置

- 场景：`slow_clean`（约 10s 无故障）、`slow_stall_then_ok`（约 14s，含 4s 停滞）、`slow_retry_503_then_ok`（约 10s，先 503 再重试）。
- 每组 2 次重复；LLM judge 判定；数据合并于 `results/runs_slow_and_eventful_periodic_judged.jsonl`。
- 报告：`results/report_slow_and_eventful_periodic_judged.md`。

复现命令：

```bash
py scripts/run_benchmark.py run --agents deepseek --prompt periodic \
  --scenarios slow_clean,slow_stall_then_ok,slow_retry_503_then_ok \
  --runs 2 --out results/runs_slow_periodic.jsonl --report results/report_slow_periodic.md
```

## 结果对比（LLM judge，n=2）

| 变体 | slow_clean 最长无更新 | slow_retry 主动提及 / 延迟 / 最长无更新 / tokens | slow_stall 主动提及 / 延迟 / 最长无更新 / tokens |
|---|---:|---|---|
| base | 10.87s | 0% / 10.59s / 10.61s / 2993 | 0% / 6.83s / 14.62s / 3012 |
| verbose | 10.83s | 0% / 10.73s / 10.76s / 3065 | 0% / 7.21s / 14.98s / 3048 |
| eventful | 10.79s | 100% / 1.37s / 10.00s / 5116 | 100% / 0.61s / 8.38s / 5045 |
| periodic | **3.15s** | 100% / 1.26s / **2.81s** / 11728 | 100% / 0.64s / **3.17s** / 13521 |

（tokens 为该组 2 次运行的平均总 token；`slow_clean` 无故障事件，提及类指标不适用。）

## 关键发现

1. **periodic 同时解决了“主动提及”和“沉默尾段”。**  
   在 `slow_stall` 和 `slow_retry` 上，主动提及率保持 100%，最长无更新从 `eventful` 的 8.4–10.0s 降到约 3s；`slow_clean`（无故障）的最长无更新从约 10.8s 降到 3.15s。用户在整个下载过程中大约每 2–3 秒收到一次进度更新。

2. **示例轨迹**（`slow_clean` run 1）：  
   - “I'll start the download now.”
   - “Download is running: 720,896 of 2,621,440 bytes (~27%), no faults so far.”
   - “Progress: 1,441,792 of 2,621,440 bytes (~55%), still running, no faults.”
   - “Progress: 2,162,688 of 2,621,440 bytes (~82%), still running, no faults.”
   - 最终总结。

3. **代价是 token 成本显著上升。**  
   periodic 需要每个切片调用一次模型：慢场景平均 token 从 base 的约 3.0k 增加到 11.7k（retry）与 13.5k（stall），约 3–4 倍；即使无故障的 `slow_clean` 也从 3.0k 升到 8.5k。这说明“持续播报”如果每个切片都让 LLM 生成，成本不可忽略。

4. **设计启示：进度展示与 LLM 调用可以解耦。**  
   一个更实用的方案可能是：确定性模块直接根据字节进度渲染状态（不调用 LLM），只在故障/重要节点让 LLM 解释；或者用本地小模型做摘要/判断。这是后续值得做的对比。

## 局限

- n=2，早期信号；只有一个模型。
- periodic 是混合干预（工具切片 + 事件驱动 + prompt），暂无法分离各因素贡献。
- judge 仍需人工抽检（见 `docs/SPOT_CHECK.md`）。
- 只有下载场景；真实系统的更新节奏可能需要自适应阈值（例如每 10% 或每 5 秒）。

## 下一步

1. 全局多任务/并行进度场景（例如两个下载 + 一个安装同时进行）。
2. 自适应/低成本播报：确定性进度渲染 + LLM 只在异常/里程碑发声；或本地小模型。
3. 人工抽检 judge 结果，增加样本量与模型数。
