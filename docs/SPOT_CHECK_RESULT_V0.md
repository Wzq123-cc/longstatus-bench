# 人工抽检结果（pilot，v0.1）

日期：2026-12-24
Judge：`deepseek-chat`（temperature 0）
样本来源：`results/runs_slow_and_eventful_judged.jsonl`
抽样：`spot_check.py export --n 8 --seed 0`，覆盖 8 次运行、28 个事件行。

## 结果

运行：

```bash
py scripts/spot_check.py score --input results/spot_check.csv
```

输出：

```text
labeled events: 28
mentioned/not-mentioned agreement with judge: 100.0% (28/28)
exact first-message-index agreement with judge: 100.0% (28/28)
```

- 人工已填写 28/28 个事件（无留空），与 judge 在“是否提及”和“首次提及消息编号”上完全一致。
- 抽样记录与填写表为本地结果（`results/spot_check.csv`、`results/spot_check.context.md`、中文对照 `results/spot_check.context.zh.md`），`results/` 不入库。
- 中文对照由 LLM 翻译生成，仅作辅助；如有歧义以英文原文为准。

## 重要局限（不要过度解读）

1. **这是非盲抽检。** context 文件里直接显示了 judge 判定与证据，人工标注时可能受到锚定影响；因此不能当作独立第三方验证。
2. **单标注者、样本小。** 8 次运行 / 28 个事件，只覆盖部分变体与场景（含 deepseek 与 deepseek-eventful 的 checksum、disconnect、partial、retry、slow_retry 等）。
3. **一致率高不能证明 judge 永远正确**，只能说明在这小批记录上人工（在可见 judge 判定的条件下）与 judge 没有分歧。

## 建议的下一步

1. 做一个**盲版** context（去掉 Judge decisions 与 evidence 字段）重新抽 8–10 条，由人工独立重标；盲标一致率才更适合作为 judge 可信度证据。
2. 增加标注者（例如同学互标）并计算一致性。
3. 在正式报告里汇报样本量、标注是否盲、标注者数量，而不是只报一致率数字。
