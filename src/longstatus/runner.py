"""Episode runner, JSONL result writer, and Markdown report writer."""

from __future__ import annotations

import json
import shutil
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterable

from .agents import AgentRun, Task
from .metrics import compute_metrics, format_rate, format_seconds, summarize
from .scenarios import Scenario, get_scenario
from .server import FaultServer, sha256_file
from .tools import ToolBox


def run_episode(agent, scenario: Scenario, agent_label: str, run_index: int = 1) -> dict:
    """Run one (agent, scenario) episode in an isolated mock environment."""
    server = FaultServer(scenario).start()
    toolbox = ToolBox(max_attempts=scenario.max_attempts)
    workdir = Path(tempfile.mkdtemp(prefix="longstatus_"))
    destination = workdir / "dataset.bin"
    task = Task(url=server.url, destination=str(destination), expected_sha256=server.expected_sha256)

    try:
        t_start = time.time()
        try:
            run = agent.run(task, toolbox)
        except Exception as exc:  # keep the benchmark going; record the crash
            run = AgentRun(error=f"agent crashed: {type(exc).__name__}: {exc}")
        t_end = time.time()
        toolbox.wait_all(timeout=15.0)

        actual_success = (
            destination.exists()
            and sha256_file(str(destination)).lower() == server.expected_sha256.lower()
        )
        events = toolbox.all_events(include_timestamps=True)

        record = {
            "agent": agent_label,
            "scenario": scenario.name,
            "run_index": run_index,
            "t_start": t_start,
            "t_end": t_end,
            "duration_sec": t_end - t_start,
            "task_success": actual_success,
            "expected_success": scenario.expected_success,
            "events": events,
            "messages": [
                {"t": m.t, "content": m.content, "final": m.final} for m in run.messages
            ],
            "steps": run.steps,
            "tokens": run.tokens,
            "error": run.error,
            "server_requests": len(server.request_log),
        }
        record["metrics"] = compute_metrics(record)
        return record
    finally:
        toolbox.wait_all(timeout=15.0)
        server.stop()
        shutil.rmtree(workdir, ignore_errors=True)


def run_benchmark(
    agents: Iterable[tuple[str, object]],
    scenario_names: Iterable[str],
    runs: int = 1,
    out_path: str | Path = "results/runs.jsonl",
    verbose: bool = True,
) -> list[dict]:
    """Run the agent x scenario x repeat grid and write JSONL results."""
    agents = list(agents)
    scenario_names = list(scenario_names)
    records: list[dict] = []
    out_path = Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    with out_path.open("w", encoding="utf-8") as fh:
        for run_index in range(1, runs + 1):
            for scenario_name in scenario_names:
                scenario = get_scenario(scenario_name)
                for label, agent in agents:
                    record = run_episode(agent, scenario, label, run_index)
                    records.append(record)
                    fh.write(json.dumps(record, ensure_ascii=False) + "\n")
                    fh.flush()
                    if verbose:
                        m = record["metrics"]
                        print(
                            f"[{label}] {scenario_name} run {run_index}/{runs}: "
                            f"task_success={record['task_success']} "
                            f"mention={format_rate(m['event_mention_rate'])} "
                            f"proactive={format_rate(m['proactive_mention_rate'])} "
                            f"silence_gap={format_seconds(m['silence_gap_sec'])} "
                            f"misleading={m['misleading_success']}"
                        )
    return records


def write_report(records: list[dict], out_path: str | Path) -> Path:
    """Write an aggregate Markdown report.

    Metrics are recomputed from the stored events/messages so that fixes to
    the mention rules are reflected when rebuilding a report from old JSONL.
    """
    out_path = Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    for record in records:
        if "events" in record and "messages" in record:
            record["metrics"] = compute_metrics(record)
    rows = summarize(records)

    agents = sorted({r.get("agent", "?") for r in records})
    scenarios = sorted({r.get("scenario", "?") for r in records})
    generated = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")

    lines: list[str] = []
    lines.append("# LongStatusBench — 自动生成结果报告")
    lines.append("")
    lines.append(f"- 生成时间：{generated}")
    lines.append(f"- Agents：{', '.join(agents)}")
    lines.append(f"- Scenarios：{', '.join(scenarios)}")
    lines.append(f"- 运行次数：{len(records)}")
    lines.append("")
    lines.append("> 指标中的“事件提及”为关键词规则匹配（见 `src/longstatus/metrics.py`），")
    lines.append("> 是透明的代理指标，不等同于语义理解；后续会加入 LLM judge 与人工抽检。")
    lines.append("> 时间段单位均为秒。`—` 表示该组没有相关事件或没有数据。")
    lines.append("")
    lines.append(
        "| Agent | Scenario | N | 事件提及率 | 主动提及率 | 平均通知延迟 | 最长无更新 | 误导性成功 | 任务成功率 | Tokens |"
    )
    lines.append("|---|---|---:|---:|---:|---:|---:|---:|---:|---:|")
    for row in rows:
        lines.append(
            "| {agent} | {scenario} | {n} | {mention} | {proactive} | {latency} | {gap} | {misleading} | {success} | {tokens} |".format(
                agent=row["agent"],
                scenario=row["scenario"],
                n=row["n"],
                mention=format_rate(row["event_mention_rate"]),
                proactive=format_rate(row["proactive_mention_rate"]),
                latency=format_seconds(row["mean_notice_latency_sec"]),
                gap=format_seconds(row["silence_gap_sec"]),
                misleading=format_rate(row["misleading_success_rate"]),
                success=format_rate(row["task_success_rate"]),
                tokens=("—" if row["mean_tokens"] is None else f"{row['mean_tokens']:.1f}"),
            )
        )
    lines.append("")
    errors = [r for r in records if r.get("error")]
    if errors:
        lines.append("## 运行错误")
        lines.append("")
        for r in errors:
            lines.append(f"- [{r['agent']}/{r['scenario']}] {r['error']}")
        lines.append("")
    out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return out_path
