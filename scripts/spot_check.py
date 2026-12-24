#!/usr/bin/env python3
"""Human spot-check helper for LLM-judge event-mention decisions.

Export a sample of judged runs to a CSV sheet plus a Markdown context file,
then score the filled sheet.

Examples:
    python scripts/spot_check.py export --input results/runs_slow_and_eventful_judged.jsonl --out results/spot_check.csv --n 8 --seed 0
    python scripts/spot_check.py score --input results/spot_check.csv

How to fill the sheet:
- `human_first_message_index`: the earliest message index (from the context
  file) that mentions the event; write `none` if no message mentions it.
  Leave blank to skip an event you did not review.
- `human_notes`: optional comments.
"""

from __future__ import annotations

import argparse
import csv
import json
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from longstatus.judge import events_of, visible_messages  # noqa: E402

FIELDNAMES = [
    "record_id",
    "agent",
    "scenario",
    "run_index",
    "event_index",
    "event_type",
    "attempt",
    "event_time_s",
    "judge_mentioned",
    "judge_first_index",
    "judge_message_time_s",
    "judge_message_final",
    "judge_evidence",
    "judge_message_text",
    "human_first_message_index",
    "human_notes",
]

# Blind exports hide all judge information from the annotator; it lives in a
# separate key file that is only merged in when scoring.
BLIND_FIELDNAMES = [f for f in FIELDNAMES if not f.startswith("judge_")]
KEY_FIELDNAMES = [
    "record_id",
    "event_index",
    "judge_mentioned",
    "judge_first_index",
    "judge_message_time_s",
    "judge_message_final",
    "judge_evidence",
    "judge_message_text",
]


def _load_records(path: Path) -> list[dict]:
    return [
        json.loads(line)
        for line in path.read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]


def _rel(record: dict, t: float) -> str:
    return f"{float(t) - float(record.get('t_start', 0.0)):.2f}"


def _record_id(record: dict) -> str:
    return f"{record['agent']}|{record['scenario']}|r{record['run_index']}"


def export_sheet(
    input_path: Path,
    out_path: Path,
    n: int,
    seed: int,
    context_path: Path | None,
    blind: bool = False,
    key_path: Path | None = None,
) -> int:
    records = _load_records(input_path)
    eligible = [
        r
        for r in records
        if events_of(r) and r.get("metrics_source") == "llm_judge" and r.get("judge")
    ]
    if not eligible:
        print("no judged records with events found", file=sys.stderr)
        return 1

    rng = random.Random(seed)
    selected = rng.sample(eligible, min(n, len(eligible))) if n > 0 else eligible
    selected.sort(key=lambda r: _record_id(r))

    rows: list[dict] = []
    context_lines: list[str] = [
        "# Blind spot-check context" if blind else "# Spot-check context",
        "",
        "All times are seconds relative to task start. Use the message indices from this file.",
        "",
    ]
    if blind:
        context_lines.extend(
            [
                "BLIND VERSION: judge decisions and evidence are NOT shown.",
                "Judge the events independently from the messages, fill the CSV, then",
                "run `spot_check.py score --input <filled.csv> --key <key.csv>`.",
                "",
            ]
        )

    for record in selected:
        record_id = _record_id(record)
        messages = visible_messages(record)
        events = events_of(record)
        judge_events = {
            d.get("index"): d
            for d in ((record.get("judge") or {}).get("events") or [])
        }

        context_lines.append(f"## {record_id}")
        context_lines.append("")
        context_lines.append("Events:")
        for i, event in enumerate(events):
            detail = str(event.get("detail", "")).replace("\n", " ")
            context_lines.append(
                f"- [e{i}] t={_rel(record, event.get('t', 0.0))}s type={event.get('type')} "
                f"attempt={event.get('attempt')} detail={detail}"
            )
        context_lines.append("")
        context_lines.append("Messages:")
        for i, message in enumerate(messages):
            content = (message.get("content") or "").strip().replace("\r\n", "\n")
            context_lines.append(
                f"- [m{i}] t={_rel(record, message.get('t', 0.0))}s "
                f"final={str(bool(message.get('final'))).lower()}: {content}"
            )
        context_lines.append("")
        if not blind:
            context_lines.append("Judge decisions:")
            for i in range(len(events)):
                decision = judge_events.get(i) or {}
                idx = decision.get("first_mention_message_index")
                evidence = decision.get("evidence", "")
                context_lines.append(
                    f"- [e{i}] -> "
                    + (f"[m{idx}]" if isinstance(idx, int) else "none")
                    + (f" (evidence: {evidence})" if evidence else "")
                )
            context_lines.append("")

        for i, event in enumerate(events):
            decision = judge_events.get(i) or {}
            idx = decision.get("first_mention_message_index")
            message = messages[idx] if isinstance(idx, int) and 0 <= idx < len(messages) else None
            rows.append(
                {
                    "record_id": record_id,
                    "agent": record["agent"],
                    "scenario": record["scenario"],
                    "run_index": record["run_index"],
                    "event_index": i,
                    "event_type": event.get("type", ""),
                    "attempt": event.get("attempt", ""),
                    "event_time_s": _rel(record, event.get("t", 0.0)),
                    "judge_mentioned": "yes" if isinstance(idx, int) else "no",
                    "judge_first_index": "" if not isinstance(idx, int) else idx,
                    "judge_message_time_s": _rel(record, message.get("t", 0.0)) if message else "",
                    "judge_message_final": (
                        str(bool(message.get("final"))).lower() if message else ""
                    ),
                    "judge_evidence": decision.get("evidence", ""),
                    "judge_message_text": " ".join(
                        (message.get("content", "") if message else "").split()
                    )[:400],
                    "human_first_message_index": "",
                    "human_notes": "",
                }
            )

    out_path.parent.mkdir(parents=True, exist_ok=True)
    context_path = context_path or out_path.with_suffix(".context.md")
    if blind:
        key_path = key_path or out_path.with_suffix(".key.csv")
        key_path.parent.mkdir(parents=True, exist_ok=True)
        with out_path.open("w", encoding="utf-8-sig", newline="") as fh:
            writer = csv.DictWriter(fh, fieldnames=BLIND_FIELDNAMES)
            writer.writeheader()
            writer.writerows([{k: row[k] for k in BLIND_FIELDNAMES} for row in rows])
        with key_path.open("w", encoding="utf-8-sig", newline="") as fh:
            writer = csv.DictWriter(fh, fieldnames=KEY_FIELDNAMES)
            writer.writeheader()
            writer.writerows([{k: row[k] for k in KEY_FIELDNAMES} for row in rows])
        context_path.write_text("\n".join(context_lines) + "\n", encoding="utf-8")
        print(f"wrote {out_path} (blind sheet, {len(rows)} event rows from {len(selected)} runs)")
        print(f"wrote {context_path} (blind context: no judge decisions)")
        print(f"wrote {key_path} (judge key; do not open until after labeling)")
        print(
            "Fill `human_first_message_index` with an integer, `none`, or leave blank, "
            "then run: python scripts/spot_check.py score --input "
            + str(out_path)
            + " --key "
            + str(key_path)
        )
        return 0

    with out_path.open("w", encoding="utf-8-sig", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=FIELDNAMES)
        writer.writeheader()
        writer.writerows(rows)

    context_path.write_text("\n".join(context_lines) + "\n", encoding="utf-8")
    print(f"wrote {out_path} ({len(rows)} event rows from {len(selected)} runs)")
    print(f"wrote {context_path} (messages and judge decisions for review)")
    print(
        "Fill `human_first_message_index` with an integer, `none`, or leave blank. "
        "Then run: python scripts/spot_check.py score --input " + str(out_path)
    )
    return 0


def _parse_human_index(value: str) -> tuple[bool, int | None]:
    text = (value or "").strip().lower()
    if text in ("", "none", "null", "-", "na", "n/a"):
        return text != "", None
    try:
        return True, int(text)
    except ValueError:
        return False, None


def score_sheet(input_path: Path, key_path: Path | None = None) -> int:
    rows = None
    last_error = None
    # Excel on Chinese Windows may save CSV as GBK/ANSI; accept that too.
    for encoding in ("utf-8-sig", "utf-8", "gb18030"):
        try:
            with input_path.open("r", encoding=encoding, newline="") as fh:
                rows = list(csv.DictReader(fh))
            break
        except UnicodeDecodeError as exc:
            last_error = exc
    if rows is None:
        raise SystemExit(f"could not decode {input_path}: {last_error}")

    if key_path is not None:
        with key_path.open("r", encoding="utf-8-sig", newline="") as fh:
            key_rows = list(csv.DictReader(fh))
        key_map = {
            (k.get("record_id", ""), str(k.get("event_index", ""))): k for k in key_rows
        }
        for row in rows:
            key = key_map.get((row.get("record_id", ""), str(row.get("event_index", ""))))
            if key is not None:
                for field in KEY_FIELDNAMES:
                    if field.startswith("judge_"):
                        row.setdefault(field, key.get(field, ""))

    labeled = []
    invalid = []
    for row in rows:
        ok, human_idx = _parse_human_index(row.get("human_first_message_index", ""))
        if not row.get("human_first_message_index", "").strip():
            continue
        if not ok:
            invalid.append(row.get("record_id", "?"))
            continue
        judged_mentioned = (row.get("judge_mentioned", "").strip().lower() == "yes")
        judge_idx_raw = (row.get("judge_first_index", "") or "").strip()
        judge_idx = int(judge_idx_raw) if judge_idx_raw.isdigit() else None
        human_mentioned = human_idx is not None
        mentioned_agree = judged_mentioned == human_mentioned
        exact_agree = mentioned_agree and (not human_mentioned or judge_idx == human_idx)
        labeled.append(
            {
                "row": row,
                "human_idx": human_idx,
                "human_mentioned": human_mentioned,
                "judge_idx": judge_idx,
                "judge_mentioned": judged_mentioned,
                "mentioned_agree": mentioned_agree,
                "exact_agree": exact_agree,
            }
        )

    if invalid:
        print(f"warning: {len(invalid)} rows have non-integer human_first_message_index: {invalid[:5]}")
    if not labeled:
        print("no labeled rows yet; fill human_first_message_index in the CSV first")
        return 1

    n = len(labeled)
    mention_agreement = sum(1 for r in labeled if r["mentioned_agree"]) / n
    exact_agreement = sum(1 for r in labeled if r["exact_agree"]) / n
    print(f"labeled events: {n}")
    print(f"mentioned/not-mentioned agreement with judge: {mention_agreement * 100:.1f}% ({sum(1 for r in labeled if r['mentioned_agree'])}/{n})")
    print(f"exact first-message-index agreement with judge: {exact_agreement * 100:.1f}% ({sum(1 for r in labeled if r['exact_agree'])}/{n})")
    disagreements = [r for r in labeled if not r["exact_agree"]]
    if disagreements:
        print("disagreements:")
        for item in disagreements:
            row = item["row"]
            print(
                f"- {row.get('record_id')} e{row.get('event_index')} ({row.get('event_type')}): "
                f"judge={item['judge_idx']} human={item['human_idx']}"
            )
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="command", required=True)

    exp = sub.add_parser("export", help="export a CSV sheet + context file for human review")
    exp.add_argument("--input", default="results/runs_slow_and_eventful_judged.jsonl")
    exp.add_argument("--out", default="results/spot_check.csv")
    exp.add_argument("--context", default=None)
    exp.add_argument("--n", type=int, default=8, help="number of runs to sample (0 = all)")
    exp.add_argument("--seed", type=int, default=0)
    exp.add_argument("--blind", action="store_true", help="hide judge info; write a separate key file")
    exp.add_argument("--key", default=None, help="key file path for --blind (default: <out>.key.csv)")

    scr = sub.add_parser("score", help="score a filled CSV sheet against the judge")
    scr.add_argument("--input", default="results/spot_check.csv")
    scr.add_argument("--key", default=None, help="judge key file for a blind sheet")

    args = parser.parse_args(argv)
    if args.command == "export":
        return export_sheet(
            Path(args.input),
            Path(args.out),
            args.n,
            args.seed,
            Path(args.context) if args.context else None,
            blind=args.blind,
            key_path=Path(args.key) if args.key else None,
        )
    if args.command == "score":
        return score_sheet(Path(args.input), Path(args.key) if args.key else None)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
