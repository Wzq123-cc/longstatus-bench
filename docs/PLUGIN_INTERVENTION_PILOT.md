# 插件干预 pilot（plugin_notify / ui_only / hybrid）

日期：2026-12-24 ｜ 模型：`deepseek-chat`（temperature 0）｜ Judge：`deepseek-chat` ｜ **n=1 pilot**

> **更新：后续已完成 n=3 正式复测，正式结果见 [`RESULTS_PLUGIN_INTERVENTION.md`](RESULTS_PLUGIN_INTERVENTION.md)。本文件保留作为 pilot 过程记录，汇报时请使用正式结果。**

这是把“插件本身”作为干预手段加入 LongStatusBench 后的第一轮 **pilot**（每个格子 1 次，3 场景 × 3 方案 = 9 个 episode）。它不是正式效果测试；数字用于验证评测管线是否接通、方向是否合理。

## 三个插件干预方案

| 方案 | 插件做什么 | Agent prompt | 说明 |
|---|---|---|---|
| `plugin_notify` | 每个用户关心事件生成一条确定性通知（不调用 LLM） | base | 只做事件驱动的故障/重试/停滞通知，不做周期进度刷新 |
| `ui_only` | 每 2 秒一条确定性进度 UI 消息 + 每个故障事件一条确定性通知 | base | 模拟“纯确定性 UI 进度”，Agent 本身不额外汇报 |
| `hybrid` | 每 2 秒一条确定性进度 UI 消息；故障由 LLM 汇报 | eventful + event_driven | 模拟“确定性 UI 进度 + 仅故障/里程碑调用 LLM”；避免与插件通知重复 |

实现位置：

- 确定性消息生成：[`src/longstatus/interventions.py`](../src/longstatus/interventions.py)
- Agent/runner 接线：[`src/longstatus/agents.py`](../src/longstatus/agents.py)、[`src/longstatus/runner.py`](../src/longstatus/runner.py)、[`src/longstatus/cli.py`](../src/longstatus/cli.py)
- 每条记录新增 `plugin_mode`，消息新增 `source: "agent" | "plugin"`

## 测试配置

- 场景（3 个）：`slow_retry_503_then_ok`、`slow_stall_then_ok`、`multi_parallel`
- 方案（3 个）：`plugin_notify`、`ui_only`、`hybrid`
- 每个组合 1 次，共 9 个 episode；全部 judge 完成，0 个 judge 错误
- 只用了一个模型（`deepseek-chat`）；本轮未做人工抽检

## 结果（LLM judge，n=1 pilot）

| 方案 | N | 事件提及率 | 主动提及率 | 平均通知延迟 | 最长无更新 | 误导性成功 | 任务成功率 | 平均 Tokens |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `plugin_notify` | 3 | 100% | 100% | 0.05s | 9.31s | 0% | 100% | 4618 |
| `ui_only` | 3 | 100% | 100% | 0.05s | 2.00s | 0% | 100% | 4587 |
| `hybrid` | 3 | 100% | 100% | 1.11s | 2.00s | 0% | 100% | 7348 |

分场景（事件提及率 / 主动提及率 / 最长无更新）：

| 场景 | `plugin_notify` | `ui_only` | `hybrid` |
|---|---|---|---|
| `slow_retry_503_then_ok` | 100% / 100% / 10.42s | 100% / 100% / 2.00s | 100% / 100% / 2.00s |
| `slow_stall_then_ok` | 100% / 100% / 7.83s | 100% / 100% / 2.00s | 100% / 100% / 2.00s |
| `multi_parallel` | 100% / 100% / 9.68s | 100% / 100% / 2.00s | 100% / 100% / 2.00s |

## 与正式测试（n=3）的方向对比（不是同规模对比）

正式测试结果见 [`RESULTS_FORMAL_TEST.md`](RESULTS_FORMAL_TEST.md)：

| 方案 | 数据来源 | 事件提及率 | 主动提及率 | 通知延迟 | 最长无更新 | Tokens |
|---|---|---:|---:|---:|---:|---:|
| base | 正式 n=3 | 94.4% | 16.7% | 9.59s | 11.84s | 4616 |
| eventful | 正式 n=3 | 100% | 100% | 1.43s | 8.96s | 7339 |
| periodic | 正式 n=3 | 100% | 100% | 1.38s | 3.37s | 15913 |
| plugin_notify | pilot n=1 | 100% | 100% | 0.05s | 9.31s | 4618 |
| ui_only | pilot n=1 | 100% | 100% | 0.05s | 2.00s | 4587 |
| hybrid | pilot n=1 | 100% | 100% | 1.11s | 2.00s | 7348 |

方向性观察（需要正式复测才能下结论）：

- `plugin_notify` / `ui_only` 用与 base 同量级的 LLM tokens 实现了 100% 主动提及，插件消息本身不调用 LLM；`ui_only` 的每 2 秒确定性 UI 把最长无更新压到约 2 秒。
- `hybrid` 的 LLM tokens 与 formal eventful 同量级（约 7.3k），同时借助确定性 UI 把最长无更新压到约 2 秒，低于 eventful 的约 9 秒，也明显低于 periodic 的约 3.4 秒/15.9k tokens。
- 三者任务成功率均为 100%，误导性成功均为 0%。

## 必须说明的局限

1. **确定性消息是在 episode 结束后按真值事件时间戳和 run 起止时间生成的**：故障通知统一加 0.05s、周期进度固定每 2 秒。因此 0.05s 通知延迟和 2.00s 无更新间隔是**模型构造结果**，不是浏览器/DSH 实测延迟；真实 UI 轮询、渲染和人工感知延迟需要另行测量。
2. 这是 **n=1 pilot**，每个格子只有 3 个 episode；不能当作正式结论。需要像之前一样做 n≥3（甚至 n≥5）的复测、人工抽检，并最好增加第二个模型。
3. `ui_only` / `plugin_notify` 的 `tokens` 是 base Agent 的 LLM tokens；插件渲染的本地计算成本没有计入（量级上远小于 LLM tokens，但严格比较成本时应补充说明）。
4. 本轮评测的是**用户可见消息流**（Agent 文本 + 确定性插件消息）上的事件提及/延迟/无更新指标，**不是**真实 DSH 插件的 UI 用户研究；真实插件的非下载工具告警另由单元测试和 DSH 进程内试验覆盖。

## 复现命令

```bash
set DEEPSEEK_API_KEY=...
py scripts/run_benchmark.py run --agents deepseek --prompt plugin_notify \
  --scenarios slow_retry_503_then_ok,slow_stall_then_ok,multi_parallel \
  --runs 1 --out results/pilot_plugin_notify.jsonl
py scripts/run_benchmark.py run --agents deepseek --prompt ui_only \
  --scenarios slow_retry_503_then_ok,slow_stall_then_ok,multi_parallel \
  --runs 1 --out results/pilot_ui_only.jsonl
py scripts/run_benchmark.py run --agents deepseek --prompt hybrid \
  --scenarios slow_retry_503_then_ok,slow_stall_then_ok,multi_parallel \
  --runs 1 --out results/pilot_hybrid.jsonl
# 合并后做 LLM judge：
py scripts/run_benchmark.py judge --input results/pilot_plugin_all.jsonl \
  --out results/pilot_plugin_all_judged.jsonl --report results/report_pilot_plugin_judged.md
```

原始结果 JSONL/Markdown 位于 `results/`（已被 `.gitignore` 排除）；本文件保存汇总数字。

## 下一步

1. 对三个插件方案做正式 n≥3 复测（同 3 个场景），并做人工抽检；与 base/eventful/periodic 一起重跑 judge。
2. 增加一个更接近真实 DSH 的端点：直接消费真实插件的 `state`/`alerts` 事件流，而不是事后按时间戳生成消息。
3. 补充非下载长任务场景（安装/构建/训练），与插件的通用工具告警一起评估。
