# 盲版人工抽检结果（pilot，v0.1）

日期：2026-12-24
Judge：`deepseek-chat`（temperature 0）
样本来源：`results/runs_slow_and_eventful_periodic_judged.jsonl`
抽样：`spot_check.py export --n 8 --seed 1 --blind`，覆盖 8 次运行、12 个事件行。

## 盲版流程

- 盲版 CSV 与 context 都不包含 judge 的 `judge_*` 字段和证据；
- judge 判定另存于 `results/spot_check_blind.key.csv`，标注完成前未打开；
- 人工根据 `spot_check_blind.context.zh.md`（英文原文 `spot_check_blind.context.md`）独立填写；
- 评分命令：

```bash
py scripts/spot_check.py score \
  --input results/spot_check_blind.csv \
  --key results/spot_check_blind.key.csv
```

## 结果

盲标初稿（人工独立填写）：

```text
labeled events: 12
mentioned/not-mentioned agreement with judge: 100.0% (12/12)
exact first-message-index agreement with judge: 83.3% (10/12)
```

两个分歧经核对均为**人工笔误**，judge 正确：

| 记录 | 事件 | 人工初填 | Judge | 核对结论 |
|---|---|---:|---:|---|
| `deepseek-eventful|retry_503_then_ok|r1` | e1 retry | 2 | 1 | 该记录只有 `[m0]`、`[m1]`，不存在 m2；`[m1] t=3.16s` 明确说自动重试并在 attempt 2 成功，应为 1 |
| `deepseek-periodic|slow_stall_then_ok|r1` | e0 stall | 1 | 3 | 事件在 t=8.47s；`[m1] t=3.87s` 在事件之前且写 “no faults so far”；`[m3] t=9.18s` 首次说 “A stall event was reported — no data for 4.25s”，应为 3 |

人工复核修正这两处笔误后：

```text
labeled events: 12
mentioned/not-mentioned agreement with judge: 100.0% (12/12)
exact first-message-index agreement with judge: 100.0% (12/12)
```

## 解释与局限

- 初稿在“是否提及”上 12/12 一致；在首次提及编号上 10/12 一致，两个分歧是人工填错位置/看错消息编号，不是 judge 漏判或错判。
- **修正是在看到 key 之后做的**，因此“修正后 100%”属于仲裁后的结果；正式报告中应同时报告初稿一致率（12/12 mention，10/12 exact index）与仲裁结论。
- 单一标注者、12 个事件、8 次运行；样本较小，且都来自同一 judge 模型与同一批实验。
- 盲版只证明了“在该样本上 judge 与独立人工判断高度一致”，不能证明 judge 永远正确。

## 两次抽检总结

| 抽检 | 运行数 | 事件数 | 是否提及一致 | 首次编号一致 | 备注 |
|---|---:|---:|---:|---:|---|
| 第一轮（非盲，seed 0） | 8 | 28 | 28/28 (100%) | 28/28 (100%) | context 含 judge 判定，可能有锚定 |
| 第二轮（盲版，seed 1） | 8 | 12 | 12/12 (100%) | 初稿 10/12，仲裁后 12/12 | 初稿两处人工笔误，judge 正确 |

## 建议下一步

1. 扩大到更多运行/事件（如 n=15–20 次运行），并覆盖 `multi_parallel`、`partial_then_fail`、`checksum_mismatch` 等更复杂/重复事件多的场景。
2. 增加第二位标注者，报告一致率与分歧仲裁。
3. 锁定标注规则后，把人工抽检作为 judge 版本更新时的回归检查。
