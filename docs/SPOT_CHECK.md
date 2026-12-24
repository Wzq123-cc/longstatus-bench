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

## 当前状态

抽检表尚未填写。建议至少标 8 条运行（约 30–60 个事件），并在正式报告中同时汇报 judge 一致率与样本量。抽检表属于本地结果，不入库（`results/` 已忽略）。
