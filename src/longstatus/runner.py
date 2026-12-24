"""Episode runner, JSONL result writer, and Markdown report writer."""

from __future__ import annotations

import json
import shutil
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterable

from .agents import AgentRun, Task, TaskItem
from .interventions import build_plugin_messages
from .metrics import compute_metrics, format_rate, format_seconds, summarize
from .scenarios import MultiScenario, Scenario, get_scenario
from .server import FaultServer, sha256_file
from .tools import ToolBox


def _combined_messages(run: AgentRun, events: list[dict], t_start: float, t_end: float, plugin_mode) -> list[dict]:
    """Agent messages plus deterministic plugin/UI messages (when enabled)."""
    messages = [
        {"t": m.t, "content": m.content, "final": m.final, "source": "agent"}
        for m in run.messages
    ]
    if plugin_mode:
        messages.extend(build_plugin_messages(events, t_start, t_end, plugin_mode))
    messages.sort(key=lambda m: float(m.get("t", 0.0)))
    return messages


def run_episode(agent, scenario, agent_label: str, run_index: int = 1) -> dict:
    """Run one (agent, scenario) episode in an isolated mock environment."""
    if isinstance(scenario, MultiScenario):
        return _run_multi_episode(agent, scenario, agent_label, run_index)
    server = FaultServer(scenario).start()
    toolbox = ToolBox(
        max_attempts=scenario.max_attempts,
        event_driven=bool(getattr(agent, "event_driven", False)),
        max_wait_slice=getattr(agent, "max_wait_slice", None),
    )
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
        plugin_mode = getattr(agent, "plugin_mode", None)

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
            "messages": _combined_messages(run, events, t_start, t_end, plugin_mode),
            "plugin_mode": plugin_mode,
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


def _run_multi_episode(agent, scenario: MultiScenario, agent_label: str, run_index: int = 1) -> dict:
    """Run a multi-file (concurrent downloads) scenario with one shared toolbox."""
    sub_scenarios = [get_scenario(file_spec.scenario) for file_spec in scenario.files]
    servers = [FaultServer(sub).start() for sub in sub_scenarios]
    max_attempts = max((sub.max_attempts for sub in sub_scenarios), default=1)
    toolbox = ToolBox(
        max_attempts=max_attempts,
        event_driven=bool(getattr(agent, "event_driven", False)),
        max_wait_slice=getattr(agent, "max_wait_slice", None),
    )
    workdir = Path(tempfile.mkdtemp(prefix="longstatus_"))
    try:
        items = [
            TaskItem(
                url=server.url,
                destination=str(workdir / file_spec.filename),
                expected_sha256=server.expected_sha256,
            )
            for server, file_spec in zip(servers, scenario.files)
        ]
        task = Task(items=items)
        t_start = time.time()
        try:
            run = agent.run(task, toolbox)
        except Exception as exc:
            run = AgentRun(error=f"agent crashed: {type(exc).__name__}: {exc}")
        t_end = time.time()
        toolbox.wait_all(timeout=20.0)

        successes = []
        for item in items:
            path = Path(item.destination)
            successes.append(
                path.exists()
                and sha256_file(str(path)).lower() == item.expected_sha256.lower()
            )
        actual_success = all(successes)
        events = toolbox.all_events(include_timestamps=True)
        plugin_mode = getattr(agent, "plugin_mode", None)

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
            "messages": _combined_messages(run, events, t_start, t_end, plugin_mode),
            "plugin_mode": plugin_mode,
            "steps": run.steps,
            "tokens": run.tokens,
            "error": run.error,
            "server_requests": sum(len(server.request_log) for server in servers),
            "n_jobs": len(items),
            "job_successes": successes,
        }
        record["metrics"] = compute_metrics(record)
        return record
    finally:
        toolbox.wait_all(timeout=20.0)
        for server in servers:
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
    Records already re-scored by the LLM judge keep their judged metrics.
    """
    out_path = Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    for record in records:
        if record.get("metrics_source") == "llm_judge" and record.get("metrics") is not None:
            continue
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
    lines.append("> `来源` 列：`rule` = 关键词规则；`llm_judge` = LLM judge 判定事件提及；`mixed` = 两种混合。")
    lines.append("> rule 是透明的代理指标，不等同于语义理解；正式对比请以 llm_judge 为准。")
    lines.append("> 时间段单位均为秒。`—` 表示该组没有相关事件或没有数据。")
    lines.append("")
    lines.append(
        "| Agent | Scenario | 来源 | N | 事件提及率 | 主动提及率 | 平均通知延迟 | 最长无更新 | 误导性成功 | 任务成功率 | Tokens |"
    )
    lines.append("|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|")
    for row in rows:
        lines.append(
            "| {agent} | {scenario} | {source} | {n} | {mention} | {proactive} | {latency} | {gap} | {misleading} | {success} | {tokens} |".format(
                agent=row["agent"],
                scenario=row["scenario"],
                source=row.get("metrics_source", "rule"),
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
    judge_errors = [r for r in records if r.get("judge_error")]
    if judge_errors:
        lines.append("## Judge 错误")
        lines.append("")
        for r in judge_errors:
            lines.append(f"- [{r['agent']}/{r['scenario']}] {r['judge_error']}")
        lines.append("")
    out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return out_path
