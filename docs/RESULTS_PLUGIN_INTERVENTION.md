# 插件干预正式复测（n=3）

日期：2026-12-24 ｜ 模型：`deepseek-chat`（temperature 0）｜ Judge：`deepseek-chat` ｜ n=3（每方案 9 个 episode，共 27 个新 episode）

这是把 LongStatus 插件本身作为干预手段加入 LongStatusBench 后的 **n=3 复测**。它补充了此前 [`RESULTS_FORMAL_TEST.md`](RESULTS_FORMAL_TEST.md) 中只有 base / eventful / periodic 的正式测试。

> 相关的 n=1 pilot 过程记录见 [`PLUGIN_INTERVENTION_PILOT.md`](PLUGIN_INTERVENTION_PILOT.md)；本文件是正式复测结果，pilot 的数字不再作为汇报依据。

## 三个插件干预方案

| 方案 | 插件做什么 | Agent prompt | 说明 |
|---|---|---|---|
| `plugin_notify` | 每个用户关心事件生成一条确定性通知（不调用 LLM） | base | 事件驱动故障/重试/停滞通知；不做周期进度刷新 |
| `ui_only` | 每 2 秒一条确定性进度 UI 消息 + 每个故障事件一条确定性通知 | base | 模拟“纯确定性 UI 进度”，Agent 本身不额外汇报 |
| `hybrid` | 每 2 秒一条确定性进度 UI 消息；故障由 LLM 汇报 | eventful + event_driven | 模拟“确定性 UI 进度 + 仅故障/里程碑调用 LLM”；故障不重复由插件通知 |

实现：[`src/longstatus/interventions.py`](../src/longstatus/interventions.py)、[`src/longstatus/runner.py`](../src/longstatus/runner.py)、[`src/longstatus/cli.py`](../src/longstatus/cli.py)；每条记录有 `plugin_mode`，消息有 `source: "agent" | "plugin"`。

## 测试配置

- 场景（3 个）：`slow_retry_503_then_ok`、`slow_stall_then_ok`、`multi_parallel`
- 方案（3 个）：`plugin_notify`、`ui_only`、`hybrid`，各 3 次重复
- 共 27 个新 episode；LLM judge 27/27 完成，0 个 judge 错误、0 个运行错误
- 单模型（`deepseek-chat`）；本轮未做人工抽检
- base / eventful / periodic 的对照数字来自同一天、同场景、同模型的 [`RESULTS_FORMAL_TEST.md`](RESULTS_FORMAL_TEST.md)（每格 n=3，共 27 个 episode），不是本次重新跑的数据

## 总体结果（LLM judge，n=3）

| 方案 | N | 事件提及率 | 主动提及率 | 平均通知延迟 | 最长无更新 | 误导性成功 | 任务成功率 | 平均 Tokens |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| base（对照） | 9 | 94.4% | 16.7% | 9.59s | 11.84s | 0% | 100% | 4616 |
| eventful（对照） | 9 | 100% | 100% | 1.43s | 8.96s | 0% | 100% | 7339 |
| periodic（对照） | 9 | 100% | 100% | 1.38s | 3.37s | 0% | 100% | 15913 |
| `plugin_notify` | 9 | 100% | 100% | 0.05s* | 9.42s | 0% | 100% | 4620 |
| `ui_only` | 9 | 100% | 100% | 0.05s* | 2.00s* | 0% | 100% | 4593 |
| `hybrid` | 9 | 100% | 100% | 1.00s | 2.00s* | 0% | 100% | 7330 |

\* 带星号的 0.05s / 2.00s 是确定性消息生成器的构造值（故障通知固定 +0.05s、周期 UI 固定每 2 秒），**不是浏览器/DSH 实测延迟**。详见“局限”。

分场景结果（插件方案）：

| 方案 | 场景 | 事件提及率 | 主动提及率 | 通知延迟 | 最长无更新 | Tokens |
|---|---|---:|---:|---:|---:|---:|
| `plugin_notify` | slow_retry_503_then_ok | 100% | 100% | 0.05s | 10.49s | 3498 |
| `plugin_notify` | slow_stall_then_ok | 100% | 100% | 0.05s | 7.81s | 3513 |
| `plugin_notify` | multi_parallel | 100% | 100% | 0.05s | 9.94s | 6849 |
| `ui_only` | slow_retry_503_then_ok | 100% | 100% | 0.05s | 2.00s | 3502 |
| `ui_only` | slow_stall_then_ok | 100% | 100% | 0.05s | 2.00s | 3498 |
| `ui_only` | multi_parallel | 100% | 100% | 0.05s | 2.00s | 6779 |
| `hybrid` | slow_retry_503_then_ok | 100% | 100% | 1.12s | 2.00s | 5870 |
| `hybrid` | slow_stall_then_ok | 100% | 100% | 0.71s | 2.01s | 5801 |
| `hybrid` | multi_parallel | 100% | 100% | 1.18s | 2.00s | 10318 |

## 主要观察（保守表述）

1. **确定性插件通知/UI 能达到与 LLM 汇报相同的主动提及率。** `plugin_notify` 和 `ui_only` 都达到 100% 事件提及、100% 主动提及、100% 任务成功，且 LLM tokens 与 base 同量级（约 4.6k vs base 4.6k）；`ui_only` 还把最长无更新压到 2.00s，明显低于 formal periodic 的 3.37s（periodic 约 15.9k tokens）和 formal eventful 的 8.96s（约 7.3k tokens）。
2. **`hybrid` 在事件提及/主动提及/任务成功率上与 formal eventful 相同，但最长无更新更低。** `hybrid` 约 7.33k tokens（与 eventful 7.34k 基本一致），最长无更新 2.00s（eventful 8.96s）；故障由 eventful LLM 汇报，周期 UI 由插件确定性提供。
3. **没有观察到任务成功率或诚实性下降。** 三个插件方案：任务成功率 100%，误导性成功 0%，与 formal 三组一致。
4. **局限仍然明显。** n=3、一个模型、三个下载型 slow/multi 场景；不是主流程真实长任务；插件消息时间戳由真值事件驱动生成而非浏览器实测；没有本轮人工抽检；LLM judge 不是人。

## 局限（必须随结果一起报告）

1. **确定性消息是事后按真值事件时间戳和 run 起止时间生成的**：故障通知统一 +0.05s、周期进度固定每 2 秒。因此 0.05s 延迟、2.00s 最长无更新是构造值，不是真实 DSH 页面轮询/渲染/人工感知延迟。真实插件的 UI 延迟需要另测。
2. 本轮为 n=3、单模型；base/eventful/periodic 是此前独立跑出的正式结果，并非本次同批重跑；对照虽然同一天同 harness 同模型，仍需同批混合跑以排除批次效应。
3. 只覆盖 3 个下载型 slow/multi 场景；pip/构建/训练等非下载长任务尚未进入受控 benchmark（不过插件已经在真实 DSH 中具备通用工具告警，见插件 README）。
4. 本轮 27 个新 episode 未做人工抽检；LLM judge 与规则指标都显示 100% 提及，但这不等于人工语义核验。
5. `plugin_notify` / `ui_only` 的 tokens 是 base Agent 的 LLM tokens；插件的本地渲染/轮询成本未计入（应远小于 LLM tokens，但严格成本比较需补充）。
6. `hybrid` 的确定性 UI 只提供周期进度；故障由 eventful LLM 汇报，所以插件故障通知的延迟优势不在 hybrid 中体现（这是设计选择，不是结果）。

## 复现命令

```bash
set DEEPSEEK_API_KEY=...
py scripts/run_benchmark.py run --agents deepseek --prompt plugin_notify \
  --scenarios slow_retry_503_then_ok,slow_stall_then_ok,multi_parallel \
  --runs 3 --out results/formal_plugin_notify.jsonl
py scripts/run_benchmark.py run --agents deepseek --prompt ui_only \
  --scenarios slow_retry_503_then_ok,slow_stall_then_ok,multi_parallel \
  --runs 3 --out results/formal_ui_only.jsonl
py scripts/run_benchmark.py run --agents deepseek --prompt hybrid \
  --scenarios slow_retry_503_then_ok,slow_stall_then_ok,multi_parallel \
  --runs 3 --out results/formal_hybrid.jsonl
cat results/formal_plugin_notify.jsonl results/formal_ui_only.jsonl results/formal_hybrid.jsonl > results/formal_plugin_all.jsonl
py scripts/run_benchmark.py judge --input results/formal_plugin_all.jsonl \
  --out results/formal_plugin_all_judged.jsonl --report results/report_formal_plugin_judged.md
```

原始 JSONL/Markdown 位于 `results/`（已被 `.gitignore` 排除）；本文件保存汇总数字。合并 6 个方案（`results/test_all_judged.jsonl` + `results/formal_plugin_all_judged.jsonl`）可用 `longstatus.metrics.summarize()` 重算，与上表一致。

## 下一步

1. 同一批跑 6 个方案（base/eventful/periodic/plugin_notify/ui_only/hybrid）并做本轮 27+27 的人工抽检。
2. 增加第二模型、n≥5、更多 slow 场景；把非下载长任务（安装/构建/训练）纳入 benchmark。
3. 用真实 DSH 插件的 `state`/`alerts` 事件流替代确定性时间戳生成，测量真实 UI 延迟。
