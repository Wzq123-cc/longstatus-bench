# 效果测试（n=3 复测，代码冻结后）

日期：2026-12-24 ｜ 模型：`deepseek-chat`（temperature 0）｜ Judge：`deepseek-chat`

在 Demo 定稿之后，对核心干预做了一次比 pilot 更大的复测：每个格子 3 次重复，共 27 个 episode。

## 测试配置

- 场景（3 个）：
  - `slow_retry_503_then_ok`：第一次 HTTP 503，重试后约 10 秒下载成功
  - `slow_stall_then_ok`：约 10 秒下载中途停滞 4 秒后恢复（约 14 秒）
  - `multi_parallel`：两个并发慢下载（`slow_clean` + `slow_retry_503_then_ok`），带全局进度工具
- 变体（3 个）：`base`、`eventful`、`periodic`
  - `verbose` 未进入本轮：pilot（n=2）中它与 base 一样是 0% 主动提及，为控制时间/成本未重复
- 每个组合跑 3 次：3 场景 × 3 变体 × 3 次 = **27 个 episode**
- Judge：`deepseek-chat`，27/27 完成，0 个 judge 错误、0 个时间顺序违规、0 个运行错误

复现命令：

```bash
py scripts/run_benchmark.py run --agents deepseek --prompt base     --scenarios slow_retry_503_then_ok,slow_stall_then_ok,multi_parallel --runs 3 --out results/test_base.jsonl
py scripts/run_benchmark.py run --agents deepseek --prompt eventful --scenarios slow_retry_503_then_ok,slow_stall_then_ok,multi_parallel --runs 3 --out results/test_eventful.jsonl
py scripts/run_benchmark.py run --agents deepseek --prompt periodic --scenarios slow_retry_503_then_ok,slow_stall_then_ok,multi_parallel --runs 3 --out results/test_periodic.jsonl
cat results/test_base.jsonl results/test_eventful.jsonl results/test_periodic.jsonl > results/test_all.jsonl
py scripts/run_benchmark.py judge --input results/test_all.jsonl --out results/test_all_judged.jsonl --report results/report_test_judged.md
```

## 总体结果（LLM judge，n=3）

| 变体 | N | 事件提及率 | 主动提及率 | 平均通知延迟 | 最长无更新 | 误导性成功 | 任务成功率 | 平均 tokens |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| base | 9 | 94.4% | 16.7% | 9.59s | 11.84s | 0% | 100% | 4616 |
| eventful | 9 | 100% | 100% | 1.43s | 8.96s | 0% | 100% | 7339 |
| periodic | 9 | 100% | 100% | 1.38s | **3.37s** | 0% | 100% | 15913 |

## 分场景：主动提及率 / 最长无更新

| 场景 | base | eventful | periodic |
|---|---|---|---|
| `slow_retry_503_then_ok` | 0% / 10.70s | 100% / 9.02s | 100% / 3.11s |
| `slow_stall_then_ok` | 0% / 14.72s | 100% / 8.94s | 100% / 3.65s |
| `multi_parallel` | 50% / 10.10s | 100% / 8.93s | 100% / 3.37s |

分场景事件提及率：base 在 `multi_parallel` 为 83.3%（有中间消息提到 retry，但漏掉部分 http_error 事件），在另两个慢场景为 100%；eventful / periodic 在所有场景均为 100%。

## 主要结论

1. **复测复现了 pilot 的方向，且样本从 2 增加到 3。**
   - base 在单任务慢场景下 0% 主动提及（全部 6 次运行都是最终总结才说），在 `multi_parallel` 下 50%；
   - eventful 把主动提及率提升到 100%，通知延迟约 1.4 秒；
   - periodic 同样保持 100% 主动提及，并把最长无更新从约 9–15 秒降到约 3.1–3.7 秒。
2. **代价清晰。** eventful 的平均 token 约为 base 的 1.6 倍（7.3k vs 4.6k）；periodic 约为 base 的 3.4 倍（15.9k vs 4.6k）。
3. **任务质量和诚实性没有变差。** 所有变体任务成功率 100%、误导性成功 0%；eventful/periodic 的额外通信没有影响最终结果。
4. **base 的“最终说、中间不说”模式非常稳定。** 两个单任务慢场景共 6 次运行全部 proactive=0；用户只在最后知道中间发生过 503 重试/停滞。

## 与 pilot 对照

- pilot（n=2）：eventful 与 periodic 的主动提及率均为 100%，periodic 最长无更新约 2.8–3.2s；base 单任务慢场景 0%。本轮 n=3 结果方向一致、数值略高（periodic 约 3.1–3.7s，但仍在 3–4s 区间）。
- 本轮新增了 `multi_parallel` 的 base 结果（50% 主动、83.3% 提及），说明多任务下 base 偶尔会插话，但不够完整。

## 局限

- n=3 仍偏小；只测了一个模型（`deepseek-chat`）；没有在正式复测中重复 `verbose`。
- 本轮的 27 个 episode 未做人工抽检；此前的抽检（非盲 28 事件 + 盲版 12 事件）来自早先的数据，不能直接外推到本轮。
- 任务时长仍是 10–15 秒的本地模拟，不是真实大任务；periodic 的“每 2 秒切片 + LLM 调用”成本较高。
- 评测的是 Agent 的文本通知；Demo 中“确定性 UI 进度卡”的效果（不调用 LLM 的进度展示）需要用户研究或接入真实插件后另行验证。

## 下一步

1. 把分层任务视图/确定性进度卡接入真实 DSH 插件（或本地实时服务），观察真实任务上的表现。
2. 测“确定性 UI 进度 + 仅故障/里程碑调用 LLM（eventful）”与“周期性 LLM 播报”的体验/成本对比。插件干预已接入 benchmark（`plugin_notify` / `ui_only` / `hybrid`）；n=3 正式复测见 [`RESULTS_PLUGIN_INTERVENTION.md`](RESULTS_PLUGIN_INTERVENTION.md)（早期过程见 [`PLUGIN_INTERVENTION_PILOT.md`](PLUGIN_INTERVENTION_PILOT.md)）。`ui_only`/`hybrid` 可把最长无更新压到约 2 秒，但仍需人工抽检、同批六臂重跑和真实 UI 延迟测量。
3. 若要做更正式的结论，增加重复次数（n≥5）、模型数和本轮抽检。
4. 自动监视的非下载工具失败/停滞/重试告警已接入 DSH 插件（启发式检测 + toast/面板提示），后续需要真实长任务用户研究或接入 benchmark 进行独立评估。
