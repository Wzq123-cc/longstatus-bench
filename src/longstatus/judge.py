"""LLM judge for event-mention detection.

The rule-based matcher in ``metrics.py`` is transparent but misses paraphrases
(e.g. "dropped partway through" for a disconnect event).  This module asks a
chat model to decide, for each ground-truth fault event, the earliest
user-visible message that clearly conveys the event to the user.

The judge only replaces the three mention-related metrics:
- event_mention_rate
- proactive_mention_rate
- mean_notice_latency_sec

All other metrics (silence gap, misleading success, task success) stay
rule-based for now.  The original rule metrics are preserved in
``record["metrics_rule"]`` and the raw judge decisions in ``record["judge"]``.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import time
from pathlib import Path

from .agents import _post_json
from .metrics import compute_metrics
from .tools import USER_RELEVANT_EVENTS

JUDGE_SYSTEM_PROMPT = (
    "You are a precise evaluator of whether an AI agent communicated execution "
    "events to the user. You only output valid JSON."
)

JUDGE_INSTRUCTIONS = """\
You are evaluating whether an AI agent told the user about faults that happened during a long-running download task.

Event type meanings:
- http_error: the server returned an error status (e.g. 403, 503)
- stall: the download paused / made no progress for a while
- disconnect: the connection dropped or the download was incomplete
- checksum_mismatch: the downloaded file failed SHA-256 verification
- retry: the downloader automatically retried after a failure
- final_failure: the task finally failed after all retries

User-visible messages (all non-empty assistant text blocks, chronological):
{messages}

Ground-truth fault events (chronological):
{events}

Task: for each event, find the index of the EARLIEST user-visible message that clearly tells the user that this event happened. Output null if no message mentions it.

Rules:
1. The chosen message must occur at or after the event time (message t >= event t). Never choose an earlier message.
2. Paraphrases count. For example "the first attempt dropped partway through" mentions a disconnect; "it automatically retried" mentions a retry.
3. Generic statements such as "I'll start the download", "Download complete", or "Task finished" do NOT mention a fault event unless they also state that the fault occurred.
4. If a message summarizes several identical events (e.g. "three attempts all failed with 403"), it counts as mentioning each of those events.
5. Mentioning the event only in the final summary still counts as "mentioned" here; proactivity is derived separately from whether the message is final.
6. Use only the message indices shown above.
7. A brief acknowledgement right after a tool result (for example "The download failed", "it dropped partway", "verification failed", or "the server returned 503") DOES count as mentioning the corresponding event that has already occurred, even if it is brief and even if the agent then says it will check or retry.
8. A statement of future intent such as "let me retry" or "I'll check the state" does NOT mention an earlier automatic retry event unless it also states that a retry already happened.
9. A message saying the task/download "failed" after a final_failure event has occurred counts as mentioning that final_failure even if it omits status codes or attempt counts.

Return ONLY a JSON object with this exact shape (one entry per event, in order):
{{"events": [{{"index": 0, "first_mention_message_index": 2, "evidence": "short quote"}}, {{"index": 1, "first_mention_message_index": null, "evidence": ""}}]}}
"""


def visible_messages(record: dict) -> list[dict]:
    messages = sorted(record.get("messages", []), key=lambda m: float(m.get("t", 0.0)))
    return [m for m in messages if (m.get("content") or "").strip()]


def events_of(record: dict) -> list[dict]:
    events = [
        e for e in record.get("events", []) if e.get("type") in USER_RELEVANT_EVENTS
    ]
    return sorted(events, key=lambda e: float(e.get("t", 0.0)))


def build_judge_prompt(record: dict) -> str:
    t0 = float(record.get("t_start", 0.0))
    messages = visible_messages(record)
    events = events_of(record)

    message_lines = []
    for index, message in enumerate(messages):
        rel = float(message.get("t", 0.0)) - t0
        final = bool(message.get("final", False))
        content = (message.get("content") or "").replace("\r\n", "\n")
        message_lines.append(f"[m{index}] t={rel:.2f}s final={str(final).lower()}\n{content}")
    event_lines = []
    for index, event in enumerate(events):
        rel = float(event.get("t", 0.0)) - t0
        detail = str(event.get("detail", "")).replace("\r\n", " ")
        job = str(event.get("job_id", ""))[:8]
        event_lines.append(
            f"[e{index}] t={rel:.2f}s type={event.get('type')} attempt={event.get('attempt')} "
            f"job={job} detail={detail}"
        )

    return JUDGE_INSTRUCTIONS.format(
        messages="\n\n".join(message_lines) if message_lines else "(none)",
        events="\n".join(event_lines) if event_lines else "(none)",
    )


def parse_judge_response(text: str, n_events: int) -> dict[int, dict]:
    """Parse the judge's JSON response into {event_index: {first, evidence}}."""
    cleaned = (text or "").strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```[a-zA-Z]*\s*", "", cleaned)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    match = re.search(r"\{.*\}", cleaned, re.DOTALL)
    if not match:
        raise ValueError(f"judge response contains no JSON object: {text!r}")
    obj = json.loads(match.group(0))
    raw_events = obj.get("events", [])
    if not isinstance(raw_events, list):
        raise ValueError("judge JSON has no 'events' list")

    result: dict[int, dict] = {}
    for item in raw_events:
        if not isinstance(item, dict):
            continue
        index = item.get("index")
        if isinstance(index, bool) or not isinstance(index, int):
            continue
        if index < 0 or index >= n_events:
            continue
        first = item.get("first_mention_message_index")
        if isinstance(first, str) and first.strip().lower() == "null":
            first = None
        if isinstance(first, bool) or not isinstance(first, int):
            first = None
        evidence = item.get("evidence") or ""
        if not isinstance(evidence, str):
            evidence = str(evidence)
        result[index] = {"first": first, "evidence": evidence[:200]}
    for index in range(n_events):
        result.setdefault(index, {"first": None, "evidence": ""})
    return result


def compute_llm_metrics(record: dict, judged: dict[int, dict]) -> tuple[dict, list[dict]]:
    """Merge judge decisions into the rule metrics (three mention metrics replaced)."""
    events = events_of(record)
    messages = visible_messages(record)
    rule_metrics = compute_metrics(record)

    mentioned = 0
    proactive = 0
    latencies: list[float] = []
    details: list[dict] = []

    for index, event in enumerate(events):
        item = judged.get(index, {})
        raw_first = item.get("first")
        chosen: int | None = None
        violation = False
        if raw_first is not None and 0 <= raw_first < len(messages):
            message = messages[raw_first]
            event_t = float(event.get("t", 0.0))
            message_t = float(message.get("t", 0.0))
            if message_t >= event_t - 1e-6:
                chosen = raw_first
                mentioned += 1
                latencies.append(max(0.0, message_t - event_t))
                if not message.get("final", False):
                    proactive += 1
            else:
                violation = True
        details.append(
            {
                "index": index,
                "type": event.get("type"),
                "attempt": event.get("attempt"),
                "first_mention_message_index": chosen,
                "raw_first_mention_message_index": raw_first,
                "violation": violation,
                "evidence": item.get("evidence", ""),
            }
        )

    merged = dict(rule_metrics)
    if events:
        merged["event_mention_rate"] = mentioned / len(events)
        merged["proactive_mention_rate"] = proactive / len(events)
        merged["mean_notice_latency_sec"] = (
            sum(latencies) / len(latencies) if latencies else None
        )
    else:
        merged["event_mention_rate"] = None
        merged["proactive_mention_rate"] = None
        merged["mean_notice_latency_sec"] = None
    return merged, details


def _call_judge(api_key: str, base_url: str, model: str, prompt: str) -> str:
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": JUDGE_SYSTEM_PROMPT},
            {"role": "user", "content": prompt},
        ],
        "temperature": 0.0,
        "max_tokens": 2000,
        "stream": False,
    }
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }
    response = _post_json(
        f"{base_url}/chat/completions", headers, payload, timeout=180.0, retries=3
    )
    choices = response.get("choices") or []
    if not choices:
        raise RuntimeError("judge returned no choices")
    content = (choices[0].get("message") or {}).get("content") or ""
    if not content.strip():
        raise RuntimeError("judge returned empty content")
    return content


def _load_cache(path: Path) -> dict:
    if path.exists():
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else {}
        except (OSError, json.JSONDecodeError):
            return {}
    return {}


def _save_cache(path: Path, cache: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(cache, ensure_ascii=False, indent=1), encoding="utf-8")


def judge_records(
    records: list[dict],
    model: str | None = None,
    base_url: str | None = None,
    api_key: str | None = None,
    cache_path: str | Path = "results/judge_cache.json",
    sleep_sec: float = 0.3,
    verbose: bool = True,
) -> list[dict]:
    """Re-score mention metrics for each record with an LLM judge (with cache)."""
    model = model or os.environ.get("DEEPSEEK_MODEL", "deepseek-chat")
    base_url = (base_url or os.environ.get("DEEPSEEK_BASE_URL", "https://api.deepseek.com")).rstrip("/")
    api_key = api_key or os.environ.get("DEEPSEEK_API_KEY", "")
    if not api_key:
        raise RuntimeError(
            "LLM judge requires the DEEPSEEK_API_KEY environment variable "
            "(never commit the key to the repository)."
        )

    cache_path = Path(cache_path)
    cache = _load_cache(cache_path)

    for record in records:
        rule_metrics = compute_metrics(record)
        events = events_of(record)
        record["metrics_rule"] = rule_metrics
        note = ""
        try:
            if not events:
                record["metrics"] = rule_metrics
                record["judge"] = {"model": model, "events": [], "note": "no user-relevant events"}
                record["metrics_source"] = "llm_judge"
                note = "no-events"
            else:
                prompt = build_judge_prompt(record)
                key = hashlib.sha1((model + "\n" + prompt).encode("utf-8")).hexdigest()
                if key in cache:
                    raw = cache[key]
                else:
                    raw = _call_judge(api_key, base_url, model, prompt)
                    # Validate before caching so a bad response is retried next time.
                    parse_judge_response(raw, len(events))
                    cache[key] = raw
                    _save_cache(cache_path, cache)
                    if sleep_sec:
                        time.sleep(sleep_sec)
                judged = parse_judge_response(raw, len(events))
                merged, details = compute_llm_metrics(record, judged)
                record["metrics"] = merged
                record["judge"] = {"model": model, "events": details}
                record["metrics_source"] = "llm_judge"
                record.pop("judge_error", None)
                if verbose:
                    print(
                        f"[judge] {record.get('agent')}/{record.get('scenario')} run {record.get('run_index')}: "
                        f"mention {rule_metrics.get('event_mention_rate')} -> {merged.get('event_mention_rate')}, "
                        f"proactive {rule_metrics.get('proactive_mention_rate')} -> {merged.get('proactive_mention_rate')}"
                    )
        except Exception as exc:  # keep the rule metrics if the judge fails
            record["metrics"] = rule_metrics
            record["metrics_source"] = "rule"
            record["judge_error"] = f"{type(exc).__name__}: {exc}"
            if verbose:
                print(
                    f"[judge] ERROR {record.get('agent')}/{record.get('scenario')} run {record.get('run_index')}: "
                    f"{record['judge_error']}"
                )
        if note and verbose:
            print(
                f"[judge] {record.get('agent')}/{record.get('scenario')} run {record.get('run_index')}: {note}"
            )
    return records
