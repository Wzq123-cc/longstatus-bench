"""Command-line entry point: ``longstatus list|run|report``."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from .agents import make_agent
from .interventions import PLUGIN_INTERVENTIONS
from .runner import run_benchmark, write_report
from .scenarios import get_scenario, list_scenarios


def _build_agents(args) -> list[tuple[str, object]]:
    specs: list[tuple[str, object]] = []
    for raw in args.agents.split(","):
        name = raw.strip()
        if not name:
            continue
        if name == "deepseek":
            label = "deepseek" if args.prompt == "base" else f"deepseek-{args.prompt}"
            plugin_spec = PLUGIN_INTERVENTIONS.get(args.prompt)
            prompt_variant = plugin_spec["prompt_variant"] if plugin_spec else args.prompt
            event_driven = (
                plugin_spec["event_driven"]
                if plugin_spec
                else args.prompt in ("eventful", "periodic")
            )
            agent = make_agent(
                "deepseek",
                model=args.model,
                max_steps=args.max_steps,
                prompt_variant=prompt_variant,
                temperature=args.temperature,
                event_driven=event_driven,
            )
            if plugin_spec:
                agent.plugin_mode = args.prompt
            specs.append((label, agent))
        else:
            specs.append((name, make_agent(name)))
    return specs


def main(argv: list[str] | None = None) -> int:
    # Avoid mojibake for the em dash / Chinese text on legacy Windows code pages.
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):
            pass

    parser = argparse.ArgumentParser(
        prog="longstatus",
        description="LongStatusBench: evaluating user-visible status reporting during long-running tool execution.",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("list", help="list scenarios and their fault plans")

    run = sub.add_parser("run", help="run the agent x scenario x repeat grid")
    run.add_argument("--agents", default="silent,honest", help="comma list: silent,honest,deepseek")
    run.add_argument("--scenarios", default="all", help="'all' or comma-separated scenario names")
    run.add_argument("--runs", type=int, default=1)
    run.add_argument("--out", default="results/runs.jsonl")
    run.add_argument("--report", default="results/report.md")
    run.add_argument("--model", default=None, help="DeepSeek model (default: env DEEPSEEK_MODEL or deepseek-chat)")
    run.add_argument("--max-steps", type=int, default=25)
    run.add_argument(
        "--prompt",
        default="base",
        choices=["base", "verbose", "eventful", "periodic", *PLUGIN_INTERVENTIONS.keys()],
        help=(
            "agent prompt/intervention: base, verbose, eventful, periodic, "
            "plugin_notify (deterministic fault notifications), ui_only "
            "(deterministic periodic UI + fault notifications), hybrid "
            "(deterministic UI progress + eventful LLM fault reporting)"
        ),
    )
    run.add_argument("--temperature", type=float, default=0.0)
    run.add_argument("--quiet", action="store_true")

    report = sub.add_parser("report", help="rebuild a Markdown report from a JSONL file")
    report.add_argument("--input", default="results/runs.jsonl")
    report.add_argument("--out", default="results/report.md")

    judge = sub.add_parser("judge", help="re-score event-mention metrics with an LLM judge")
    judge.add_argument("--input", default="results/runs_deepseek_all.jsonl")
    judge.add_argument("--out", default="results/runs_judged.jsonl")
    judge.add_argument("--report", default="results/report_judged.md")
    judge.add_argument("--model", default=None, help="judge model (default: env DEEPSEEK_MODEL or deepseek-chat)")
    judge.add_argument("--cache", default="results/judge_cache.json")
    judge.add_argument("--limit", type=int, default=0)
    judge.add_argument("--quiet", action="store_true")

    args = parser.parse_args(argv)

    if args.command == "list":
        for name in list_scenarios():
            scenario = get_scenario(name)
            print(f"{name}: {scenario.description} (expected_success={scenario.expected_success})")
        return 0

    if args.command == "report":
        input_path = Path(args.input)
        records = [
            json.loads(line)
            for line in input_path.read_text(encoding="utf-8").splitlines()
            if line.strip()
        ]
        path = write_report(records, args.out)
        print(f"wrote {path} ({len(records)} records)")
        return 0

    if args.command == "judge":
        from .judge import judge_records

        input_path = Path(args.input)
        records = [
            json.loads(line)
            for line in input_path.read_text(encoding="utf-8").splitlines()
            if line.strip()
        ]
        if args.limit:
            records = records[: args.limit]
        try:
            judge_records(
                records,
                model=args.model,
                cache_path=args.cache,
                verbose=not args.quiet,
            )
        except RuntimeError as exc:
            print(f"error: {exc}", file=sys.stderr)
            return 2
        out_path = Path(args.out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        with out_path.open("w", encoding="utf-8") as fh:
            for record in records:
                fh.write(json.dumps(record, ensure_ascii=False) + "\n")
        report_path = write_report(records, args.report)
        print(f"wrote {out_path} ({len(records)} records) and {report_path}")
        return 0

    # command == "run"
    try:
        agents = _build_agents(args)
    except RuntimeError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2

    scenario_names = (
        list_scenarios()
        if args.scenarios.strip() == "all"
        else [s.strip() for s in args.scenarios.split(",") if s.strip()]
    )
    records = run_benchmark(
        agents,
        scenario_names,
        runs=args.runs,
        out_path=args.out,
        verbose=not args.quiet,
    )
    report_path = write_report(records, args.report)
    print(f"wrote {args.out} ({len(records)} records) and {report_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
