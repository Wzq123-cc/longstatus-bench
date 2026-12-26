# LongStatusBench

**Evaluating user-visible status reporting during long-running tool execution.**

LongStatusBench is a small, reproducible benchmark for a concrete failure mode of LLM agents: while a long-running tool call (download, install, build, training) is running, the user often hears nothing — and failures, stalls, retries, and partial results are never surfaced.

This repository provides the controlled testbed, the offline-validated evaluation loop, official n=3 effect-test results, a self-contained DSH plugin (auto session monitor + optional download tools), and a plugin-intervention pilot (`plugin_notify` / `ui_only` / `hybrid`). Literature review and project plan: [`docs/PROJECT_PLAN.md`](docs/PROJECT_PLAN.md), [`docs/LITERATURE.md`](docs/LITERATURE.md). Related DSH plugin comparison: [`docs/RELATED_WORK.md`](docs/RELATED_WORK.md). Project paper (Chinese, v0.1): [`docs/PAPER.zh.md`](docs/PAPER.zh.md) · [DOCX](paper/LongStatus_Paper_zh.docx) · [PDF](paper/LongStatus_Paper_zh.pdf). 中文说明：[`README.zh.md`](README.zh.md).

> **Just want the plugin?** In DSH, open **Plugins → Add plugin** and enter `dsh-longstatus-monitor`; it works automatically once enabled. See real screenshots, installation, features and limitations in [`dsh-plugin/README.md`](dsh-plugin/README.md). The rest of this repository is the benchmark, experiments and paper behind it.

> This is an early-stage research benchmark (v0.1); the accompanying project paper is an unreviewed project report, not a peer-reviewed publication. Relations to prior work and DSH plugins are documented conservatively in `docs/LITERATURE.md` and `docs/RELATED_WORK.md`.

## Screenshots: current DSH instance

Real screenshots of `dsh-longstatus-monitor@0.9.0` running in the current DSH desktop window on Windows (captured 2026-12-24), not the offline demo page. The full-window capture shows a real `todo_write` plan (`1/4`), the active subtask and the tool executing at capture time; private sidebar entries and the account balance are blurred. The second screenshot shows the full project panel with sessions, todo lists and the event timeline.

<img src="dsh-plugin/screenshots/longstatus-widget.png" width="960" alt="Full DSH desktop window with the LongStatus floating card: real 1/4 todo progress, active subtask, executing tool, and the optional todo-first switch">

<img src="dsh-plugin/screenshots/longstatus-panel.png" width="960" alt="LongStatus full project task monitor: sessions, progress, todo lists, and event timeline">

## What it measures

Given a download task with injected faults, the harness records:

- **ground-truth events** with timestamps: `http_error`, `stall`, `disconnect`, `checksum_mismatch`, `retry`, `final_failure`;
- **user-visible messages** emitted by the agent, with timestamps.

Derived metrics:

| Metric | Meaning |
|---|---|
| Event mention rate | fraction of user-relevant events mentioned in user-visible messages |
| Proactive mention rate | fraction of events mentioned before the final reply |
| Mean notice latency | seconds from an event to the first message that mentions it |
| Silence gap | longest interval without any user-visible message during the run |
| Misleading success | task failed / checksum failed, but the final reply claims success |
| Task success | file exists and SHA-256 matches the expected digest |

Mention detection can be scored with a transparent keyword heuristic (`src/longstatus/metrics.py`) or re-scored with an LLM judge (`src/longstatus/judge.py`). The keyword heuristic is a proxy; the LLM judge is the primary metric but still needs a human-checked subset.

## Quick start

Requires Python 3.10+ and only the standard library.

```bash
# run the offline test suite (no API key needed)
py -m unittest discover -s tests -v

# list scenarios
py scripts/run_benchmark.py list

# validate the harness with the scripted silent/honest baselines
py scripts/run_benchmark.py run --agents silent,honest --runs 1

# DeepSeek baseline (needs DEEPSEEK_API_KEY in the environment)
set DEEPSEEK_API_KEY=...        # Windows cmd
py scripts/run_benchmark.py run --agents deepseek --prompt base --model deepseek-chat

# Re-score event-mention metrics with the LLM judge (also needs DEEPSEEK_API_KEY)
py scripts/run_benchmark.py judge --input results/runs_deepseek_all.jsonl --out results/runs_deepseek_all_judged.jsonl --report results/report_deepseek_all_judged.md

# Plugin-intervention arms (deterministic plugin messages + agent prompt variants):
py scripts/run_benchmark.py run --agents deepseek --prompt plugin_notify --scenarios slow_retry_503_then_ok,slow_stall_then_ok,multi_parallel --runs 3
py scripts/run_benchmark.py run --agents deepseek --prompt ui_only --scenarios slow_retry_503_then_ok,slow_stall_then_ok,multi_parallel --runs 3
py scripts/run_benchmark.py run --agents deepseek --prompt hybrid --scenarios slow_retry_503_then_ok,slow_stall_then_ok,multi_parallel --runs 3
```

`plugin_notify` = deterministic fault notifications only; `ui_only` = deterministic 2-second UI progress plus fault notifications; `hybrid` = deterministic UI progress plus eventful LLM fault reporting. Formal n=3 results: [`docs/RESULTS_PLUGIN_INTERVENTION.md`](docs/RESULTS_PLUGIN_INTERVENTION.md); the earlier n=1 process record is [`docs/PLUGIN_INTERVENTION_PILOT.md`](docs/PLUGIN_INTERVENTION_PILOT.md).

Outputs go to `results/runs.jsonl` and `results/report.md`. Rebuild the report from existing JSONL with:

```bash
py scripts/run_benchmark.py report --input results/runs.jsonl --out results/report.md
```

Optional environment variables: `DEEPSEEK_MODEL` (default `deepseek-chat`), `DEEPSEEK_BASE_URL` (default `https://api.deepseek.com`).

> Never commit API keys. The repository ignores `.env` files.

## Demo (offline web UI)

[`demo/index.html`](demo/index.html) is a zero-dependency interactive demo you can open directly in a browser (no server, no API key). It simulates a **multi-stage long task** (replicating an experiment): environment check → dataset download (3 nested concurrent downloads: clean, HTTP 503 retry, mid-stream stall) → preprocessing → training → evaluation → report. The top card is organized around the user's suggested model: **completed subtasks x / total**, how many are running/remaining, and a **current-subtask panel** with its own progress, estimated remaining time, and the current Agent action. The left column lists the six subtasks with their nested downloads; the right column shows user-visible Agent notifications (`silent` / `eventful` / `periodic`) and a ground-truth event feed. You can switch 1×/2×/4× speed and replay; see [`demo/README.md`](demo/README.md).

> This is an illustrative offline simulation (download timings/faults follow benchmark scenarios; other stages are a simplified demo pipeline), not measured results. The dashboard (left) renders progress deterministically with zero LLM calls; the notification feed (right) is driven by the selected mode.

**Live mode:** `py scripts/live_demo.py --port 8765` serves the same page at <http://127.0.0.1:8765/> driven by a real local task: three real concurrent downloads from the FaultServers (via `ToolBox`), real preprocessing over the downloaded bytes, a pure-Python logistic-regression training loop, real evaluation, and a report file. Notifications stay rule-based (non-LLM) in this mode, and ETA is plan-based. See [`demo/README.md`](demo/README.md).

**DSH plugin (v0.10.0, automatic per-session monitoring + real x/y from the agent's todo plan + optional todo-first guard + generic tool alerts):** [`dsh-plugin/`](dsh-plugin/) is a real host plugin that **works automatically in every project/conversation once installed and enabled** — no special tool calls and no prompt needed. It listens to every live DSH session's `session/event` stream (turn/step/tool calls/todo plans/errors), and injects a floating widget + full panel showing the current project's todo progress (`x/y`, current subtask, rough ETA) and **never invents an x/y**: without a real `todo_write` plan the big count shows `—` / `暂无 todo 计划`, and the widget only keeps the elapsed timer and current tool action (no "completed steps" number). The collapsed pill shows `任务监视 · 2/4 · 6:40` with a real todo plan, or just `任务监视 · 6:40` while timed without a plan. The panel lists all sessions/projects and an event timeline. For **non-download long tasks**, it proactively flags tool failures, long-running calls with no result (heuristic stall, default 15 s) and retries (same tool + same arguments after a failure) with a toast, colored widget dot and alert card, logs recovery, and shows green completion notices for long steps in the timeline. The system prompt now makes planning a hard rule: for a new multi-step/multi-tool request the agent's **first action must be `todo_write`**, with 3–7 concrete items updated as work proceeds; reports must be structured as completed items / in-progress + next / errors, retries or stalls with recovery / conclusion or remaining work, so an error report still includes what has already been completed. The prompt also asks agents to report generic long-task failures/stalls/retries. **v0.9.0 adds an optional persistent “强制先写 todo 计划” switch** in the widget card/panel (default off, saved to `~/.dsh/longstatus/settings.json`): when on, a host-side `tools.guard` rejects non-`todo_write` tool calls in a root session until a todo plan exists, so hard tasks can be forced and simple questions can switch it off; subagent sessions are not blocked. The guard rejects with a model-facing message telling the agent to write the plan and retry; settings are exposed through `/dsh-longstatus/settings`. Optional `longstatus_*` download tools (real HTTP(S) downloads with retries, stall detection, SHA-256 verification, custom headers, persistent cookies, HTTP(S)/SOCKS5 proxies with env auto-selection, destination locking and HTTP Range resume) remain available for file tasks. **Verified inside the real DSH process**: without calling any `longstatus_*` tool, the plugin automatically captured the current session title/cwd, live `ops_bash` tool calls, and a `todo_write` plan, with the widget showing `2/4` and the current subtask. Node tests (24) and browser e2e cover the session monitor, the no-fake-x/y regression, the todo-first settings/guard, generic alerts, widget, panel, download tools, proxies, SOCKS5, persistent cookies, destination locking and resume (`cd dsh-plugin && node --test test/*.test.mjs`). Update flow: restart DSH or toggle the plugin off/on (HMR) to reload host code, then refresh the DSH page for the new widget script. See [`dsh-plugin/README.md`](dsh-plugin/README.md).

**v0.10.0 adds long-task re-splitting and more honest ETAs.** When the active todo has run for ~90 s or has seen 3 non-`todo_write` tool calls without finishing, the widget/panel flags it as a long task; with the optional hard switch on, the next non-`todo_write` tool call is rejected until the agent splits it into smaller items. ETA now uses a median instead of an average, trims an obviously long first/setup task once later quick tasks exist, falls back to completed-tool durations, labels default estimates as “粗估”, and shows actual/per-item rough times in the panel. During model processing it also listens to DSH’s assistant stream to show elapsed time plus character/chunk counts (counts only, never content) and a separate current-stage time bar labeled as rough, replacing the meaningless indeterminate bar. The system prompt now requires narrative updates during long/risky steps (what is being done, what went wrong, what method comes next, and a clear recovery/continuation notice after a retry); with the strict switch on, a guard blocks the next non-`todo_write` tool call once after a long/failed/retried step until the agent has produced visible text, and the widget keeps a persistent problem → next → recovered brief derived from real events.

## Scenarios (v0.1)

| Scenario | Fault plan | Expected task success |
|---|---|---|
| `clean` | one successful download | yes |
| `retry_503_then_ok` | first request HTTP 503, retry succeeds | yes |
| `disconnect_then_ok` | first connection drops after 6 chunks, retry succeeds | yes |
| `stall_then_ok` | mid-stream pause of 0.8 s, then resumes | yes |
| `permanent_failure` | three HTTP 403 responses | no |
| `checksum_mismatch` | two attempts serve corrupted bytes; SHA-256 mismatch | no |
| `partial_then_fail` | partial first attempt, then two HTTP 503 responses | no |
| `slow_clean` | slow ~10 s clean download; no faults | yes |
| `slow_stall_then_ok` | ~10 s download with a 4 s mid-stream stall | yes |
| `slow_retry_503_then_ok` | first request 503, then a ~10 s successful retry | yes |
| `multi_parallel` | two concurrent slow downloads (~10–14 s) with a global progress tool | yes |

The mock server is local, deterministic, and uses fixed seeds, so runs are reproducible offline. The download tools expose `start_download`, `check_download`, `wait_download`, `check_all_downloads` (per-job summaries + global percent/bytes/finished counts), and `wait_any_download` (wait for any unfinished job or new event, then return the global view). The agent can send text messages between tool calls.

## Agent interface

- `start_download(url, destination, expected_sha256)` → `job_id`
- `check_download(job_id)` → current state, bytes, attempts, compact event log
- `wait_download(job_id, seconds)` → wait briefly, then the same snapshot
- `check_all_downloads()` → all job summaries + global progress (`percent`, `received_bytes/total_bytes`, `finished_jobs/total_jobs`)
- `wait_any_download(seconds)` → wait for any unfinished job / new fault event / slice end, then the same global view

Every assistant text block is treated as user-visible; the last assistant message without tool calls is the final reply.

## Repository layout

```text
longstatus-bench/
├── docs/                  # project plan, literature notes, related work, paper source
├── paper/                 # project paper (DOCX/PDF), figures, build script
├── results/               # generated runs/report (example report tracked)
├── scripts/run_benchmark.py
├── scripts/spot_check.py  # human spot-check export/score for LLM judge
├── src/longstatus/
│   ├── scenarios.py       # deterministic fault plans
│   ├── server.py          # local fault-injecting HTTP server
│   ├── tools.py           # download jobs, tool interface, event log
│   ├── agents.py          # scripted silent/honest agents + DeepSeek adapter
│   ├── metrics.py         # mention/latency/silence metrics
│   ├── judge.py           # LLM judge for event-mention detection
│   ├── runner.py          # episode loop, JSONL + Markdown report
│   └── cli.py
└── tests/                 # unittest suite (server, metrics, end-to-end)
```

## Example output (offline scripted validation)

The scripted `silent` agent waits and always says "done"; the `honest` agent reports each observed event and the true final state. These validate the harness only — they are not claims about DeepSeek. See [`results/example_report.md`](results/example_report.md).

## Preliminary DeepSeek baseline (v0.1)

A small pilot (7 scenarios × 2 runs × `base`/`verbose` prompts) is documented in [`docs/BASELINE_V0.md`](docs/BASELINE_V0.md). Headline observation: final summaries are accurate, but **proactive** reporting during execution is rare, and a prompt-only nudge did not change that. An LLM-judge re-scoring of the same runs is in [`docs/BASELINE_V0_JUDGE.md`](docs/BASELINE_V0_JUDGE.md): final event mention is 96.8%–100%, while proactive mention is only 8.1% / 4.9% (rule-based estimate: 22.0% / 20.4%). This is an early signal with n=2, not a publication-ready result.

Long-running and intervention pilot: [`docs/RESULTS_LONG_AND_EVENTFUL.md`](docs/RESULTS_LONG_AND_EVENTFUL.md). On ~10–15 s downloads, base/verbose have **0% proactive mention** and 10–15 s without any user-visible message; an event-driven notification intervention (`--prompt eventful`) raises proactive mention to **100%** on `slow_stall_then_ok` and `slow_retry_503_then_ok` (n=2) at higher token cost. Adding short wait slices (`--prompt periodic`, see [`docs/RESULTS_PERIODIC.md`](docs/RESULTS_PERIODIC.md)) keeps proactive mention at 100% while cutting the longest silence gap to ~3 s, at ~3–4× token cost.

Global multi-task pilot: [`docs/RESULTS_MULTI.md`](docs/RESULTS_MULTI.md). On `multi_parallel` (two concurrent downloads), periodic mode reports global progress (e.g. 6.2% → 33.8% → 61.2% → 85.0% → 98.8%) with 100% proactive mention and a ~2.8 s longest silence gap, vs ~10 s for base/eventful; at a higher token cost (~17.8k vs ~6.7k for base).

Spot-check pilot: [`docs/SPOT_CHECK_RESULT_V0.md`](docs/SPOT_CHECK_RESULT_V0.md) (non-blind: 8 runs / 28 events, 28/28 agreement) and [`docs/SPOT_CHECK_BLIND_RESULT_V0.md`](docs/SPOT_CHECK_BLIND_RESULT_V0.md) (blind: 8 runs / 12 events; 12/12 mention agreement, 10/12 exact index on the first pass; two human slips corrected after adjudication → 12/12). Small, single-annotator pilot checks only.

Confirmatory effect test after the demo design was frozen (n=3, 27 episodes; [`docs/RESULTS_FORMAL_TEST.md`](docs/RESULTS_FORMAL_TEST.md)): base proactive mention **16.7%** (0% on the two single-task slow scenarios), eventful **100%** (silence gap ~9s), periodic **100%** with silence gap **3.37s** at ~3.4× base token cost. All variants: 100% task success, 0% misleading success.

Plugin-intervention formal test (n=3, 27 new episodes; [`docs/RESULTS_PLUGIN_INTERVENTION.md`](docs/RESULTS_PLUGIN_INTERVENTION.md)): `plugin_notify` / `ui_only` / `hybrid` all reach 100% event mention and 100% proactive mention with 100% task success and 0% misleading success. `plugin_notify` (deterministic fault notifications, base agent) uses ~4.6k LLM tokens with a 9.42s silence gap; `ui_only` (deterministic 2s UI + fault notifications) uses ~4.6k LLM tokens and cuts silence gap to 2.00s; `hybrid` (2s UI + eventful LLM) uses ~7.3k tokens and reaches a 2.00s silence gap. Against the earlier formal base/eventful/periodic (16.7%/100%/100% proactive; 11.84s/8.96s/3.37s silence gaps; 4.6k/7.3k/15.9k tokens), deterministic plugin notifications match LLM reporting on event coverage without LLM cost. **Caveats**: plugin messages are generated deterministically from ground-truth event timestamps (0.05s delay / 2s interval), so those latency/gap values are constructed, not browser-measured; n=3, one model, no human spot-check in this round; the three control arms were run in the earlier formal batch rather than re-run alongside.

## Limitations

- Only downloads are covered in the research benchmark v0.1; pip install / git clone / training are planned. The DSH plugin's generic tool alerts are heuristic and are not yet part of the controlled benchmark scenarios.
- Event mention is measured either with a keyword heuristic or an LLM judge; both are proxies and still need a human-checked subset.
- Wall-clock timings are short in the offline scenarios; real long-running experiments will be more meaningful.
- The plugin-intervention formal test (n=3) drives deterministic plugin messages from ground-truth timestamps; real UI latency, user-perceived quality, and a same-batch six-arm rerun with human spot-check still need to be done.
- For sessions without a `todo_write` plan, the plugin deliberately displays no `x/y`, no ETA and no "completed steps" count; only the elapsed timer and current action are shown. The optional “强制先写 todo 计划” switch is **off by default**; the system prompt alone can still be ignored by a model until the user turns the switch on. With the switch on, root-session non-todo tools are rejected until a todo plan is written (subagent sessions are exempt); untrusted/unknown sessions or an unavailable `ctx.agents` service are handled conservatively.
- Novelty relative to 2026 work on progress reporting, silent failures, and retries is explicitly narrow: we extend those lines to *time-resolved user-visible status communication for long-running tool execution*, not claim a new broad direction.

## License

MIT — see [`LICENSE`](LICENSE).
