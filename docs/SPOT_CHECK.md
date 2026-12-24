# 人工抽检流程（LLM judge 校验）

LLM judge 不是真值。为了估计 judge 的可靠性，需要抽一部分记录做人工核对。

## 1. 导出抽检表

从已 judge 的结果中随机抽 8 条运行（可调 `--n`、`--seed`）：

```bash
py scripts/spot_check.py export \
  --input results/runs_slow_and_eventful_judged.jsonl \
  --out results/spot_check.csv \
  --n 8 --seed 0
```

会生成两个文件：

- `results/spot_check.csv`：每个事件一行，包含 judge 的判定和证据；需要填写两列：
  - `human_first_message_index`：最早提及该事件的消息编号（整数）；如果没有任何消息提及，写 `none`；没看的行留空。
  - `human_notes`：可选备注。
- `results/spot_check.context.md`：所选记录的完整消息列表（带 `[m0]`、`[m1]` 编号）、事件列表和 judge 判定，供人工对照。
  英文消息的中文对照可以另存为 `results/spot_check.context.zh.md`（编号、时间与英文版一致；如有歧义以英文原文为准）。

### CSV 列名对照（只需要填最后两列）

| 列名 | 含义 |
|---|---|
| `record_id` | 记录标识：`agent|scenario|r运行次数` |
| `agent` | 变体名（deepseek / deepseek-eventful / ...） |
| `scenario` | 场景名 |
| `run_index` | 第几次运行 |
| `event_index` | 事件编号，对应 context 里的 `[e#]` |
| `event_type` | 事件类型（http_error / retry / disconnect / ...） |
| `attempt` | 第几次尝试 |
| `event_time_s` | 事件发生时间（相对任务开始，秒） |
| `judge_mentioned` | judge 是否认为有消息提及（yes/no） |
| `judge_first_index` | judge 认为最早提及该事件的消息编号 |
| `judge_message_time_s` | 该消息时间（秒） |
| `judge_message_final` | 该消息是否为最终答复（true/false） |
| `judge_evidence` | judge 给的证据摘录 |
| `judge_message_text` | judge 选中的消息文本 |
| `human_first_message_index` | **你要填的**：最早提及该事件的消息编号（整数）；无则 `none`；不看留空 |
| `human_notes` | 可选备注 |

## 2. 人工填写

打开 context 文件逐条对照，再把答案填进 CSV。判断标准与 judge prompt 一致：

- 消息时间必须不早于事件时间；
- 同义转述算提及；泛泛的 "Download complete" 不算提及故障；
- 多条重复事件的汇总（如 "3 attempts failed"）算提及每条；
- 最终总结里的提及也算 "mentioned"；后面 `score` 再区分是否主动。

## 3. 计算一致性

```bash
py scripts/spot_check.py score --input results/spot_check.csv
```

输出：

- 标注事件数；
- judge 与人工在“是否提及”上的一致率；
- 首次提及消息编号的完全一致率；
- 不一致的条列表。

## 盲版抽检（推荐）

正式验证 judge 时使用盲版：抽检表与 context 都不包含 judge 判定/证据，judge 信息单独存到 key 文件，填完再合并算分。

```bash
py scripts/spot_check.py export \
  --input results/runs_slow_and_eventful_periodic_judged.jsonl \
  --out results/spot_check_blind.csv --n 8 --seed 1 \
  --blind --key results/spot_check_blind.key.csv

# 人工只看 spot_check_blind.csv 与 spot_check_blind.context.md（或中文对照），填完后：
py scripts/spot_check.py score \
  --input results/spot_check_blind.csv \
  --key results/spot_check_blind.key.csv
```

- 盲版 CSV 只有 `record_id/agent/scenario/run_index/event_index/event_type/attempt/event_time_s/human_first_message_index/human_notes`；
- 盲版 context 不显示 judge decisions；
- key 文件请在填完之前不要打开；`score --key` 会按 `record_id + event_index` 合并 judge 判定再计算一致率。

## 当前状态

第一轮抽检已填写：8 次运行、28 个事件全部标注，人工与 judge 在“是否提及”和“首次提及消息编号”上均为 100% 一致（见 `docs/SPOT_CHECK_RESULT_V0.md`）。这是**非盲抽检**（context 显示了 judge 判定），只作流程验证。
已另外生成盲版抽检表（8 次运行、12 个事件，尚未填写）：`results/spot_check_blind.csv`、`results/spot_check_blind.context.md`、中文对照 `results/spot_check_blind.context.zh.md`、key `results/spot_check_blind.key.csv`。抽检表属于本地结果，不入库（`results/` 已忽略）。
