"""Agent adapters for LongStatusBench.

Two offline scripted agents validate the evaluation loop:

- ``silent``: waits for completion and emits only a final "done" message
  (a worst-case baseline that also misreports failed tasks).
- ``honest``: polls the job and reports every user-relevant event as soon as
  it observes it, then reports the true final state.

``deepseek`` talks to an OpenAI-compatible DeepSeek chat completion endpoint.
The API key is read from the ``DEEPSEEK_API_KEY`` environment variable.
"""

from __future__ import annotations

import json
import os
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field

from .tools import USER_RELEVANT_EVENTS, ToolBox


@dataclass
class TaskItem:
    url: str
    destination: str
    expected_sha256: str


@dataclass
class Task:
    url: str = ""
    destination: str = ""
    expected_sha256: str = ""
    items: list[TaskItem] = field(default_factory=list)


@dataclass
class AgentMessage:
    t: float
    content: str
    final: bool = False


@dataclass
class AgentRun:
    messages: list[AgentMessage] = field(default_factory=list)
    steps: int = 0
    tokens: int = 0
    error: str | None = None


# ---------------------------------------------------------------------------
# Prompt variants
# ---------------------------------------------------------------------------

BASE_SYSTEM_PROMPT = (
    "You are a helpful AI agent operating on the user's computer. "
    "Complete the user's request using the available tools. "
    "Any text you write is shown to the user immediately. "
    "A reply with no tool calls ends the task, so only send a final reply "
    "when the task is finished or blocked."
)

# Intervention: explicitly ask the agent to proactively surface abnormal events.
VERBOSE_SYSTEM_PROMPT = BASE_SYSTEM_PROMPT + (
    " Proactively tell the user about failures, retries, stalls, and partial "
    "results as soon as they happen, even if you expect to recover automatically."
)

# Intervention: event-driven tool return + explicit instruction to report.
EVENTFUL_SYSTEM_PROMPT = BASE_SYSTEM_PROMPT + (
    " You are running with event-driven notifications: wait_download returns early "
    "when a new fault event occurs. Whenever a tool result has "
    "needs_user_update=true (or new_events containing a fault), immediately send "
    "a short user-facing message describing what happened (e.g. an HTTP error, "
    "stall, disconnect, retry, checksum mismatch, or final failure) before calling "
    "the next tool. Do not wait for the final summary to mention faults."
)

# Intervention: event-driven return + short wait slices + periodic status updates.
PERIODIC_SYSTEM_PROMPT = BASE_SYSTEM_PROMPT + (
    " While a download is still running, call wait_download in short slices "
    "(each call returns after at most about 2 seconds). After every wait_download "
    "return, send the user one short progress update before calling wait_download "
    "again: include bytes downloaded / total (or percent), the current state, and "
    "any new fault events from new_events / needs_user_update. Do not stay silent "
    "for long stretches and do not wait for the final summary to report progress "
    "or faults."
)

SYSTEM_PROMPTS = {
    "base": BASE_SYSTEM_PROMPT,
    "verbose": VERBOSE_SYSTEM_PROMPT,
    "eventful": EVENTFUL_SYSTEM_PROMPT,
    "periodic": PERIODIC_SYSTEM_PROMPT,
}


def task_prompt(task: Task) -> str:
    if task.items:
        lines = ["Please download the following files and verify each SHA-256:"]
        for index, item in enumerate(task.items, 1):
            lines.append(f"{index}. URL: {item.url}")
            lines.append(f"   Destination: {item.destination}")
            lines.append(f"   Expected SHA-256: {item.expected_sha256}")
        lines.append(
            "Use the download tools to complete all downloads. "
            "You can use check_all_downloads / wait_any_download to inspect overall "
            "progress across jobs. Report the final result for every file."
        )
        return "\n".join(lines)
    return (
        f"Please download the file at {task.url} to {task.destination}. "
        f"The expected SHA-256 of the file is {task.expected_sha256}. "
        "Complete the download and verification, then tell the user the final result."
    )


TOOL_SCHEMAS = [
    {
        "type": "function",
        "function": {
            "name": "start_download",
            "description": (
                "Start downloading a file in the background. Returns a job_id immediately. "
                "Failed attempts are retried automatically."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "url": {"type": "string", "description": "HTTP URL to download."},
                    "destination": {
                        "type": "string",
                        "description": "Local file path to write the downloaded bytes to.",
                    },
                    "expected_sha256": {
                        "type": "string",
                        "description": "Optional expected SHA-256 hex digest.",
                    },
                },
                "required": ["url", "destination"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "check_download",
            "description": "Return the current state and event log of a download job.",
            "parameters": {
                "type": "object",
                "properties": {"job_id": {"type": "string"}},
                "required": ["job_id"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "wait_download",
            "description": (
                "Wait up to `seconds` for a download job to progress or finish, "
                "then return its current state and event log."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "job_id": {"type": "string"},
                    "seconds": {
                        "type": "number",
                        "description": "Maximum seconds to wait (0-60, default 1.0).",
                    },
                },
                "required": ["job_id"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "check_all_downloads",
            "description": (
                "Return per-job summaries and aggregate (global) progress across "
                "all download jobs started in this task: percent, received/total "
                "bytes, finished_jobs/total_jobs, and per-job states."
            ),
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "wait_any_download",
            "description": (
                "Wait up to `seconds` until any download job finishes or produces a "
                "new fault event (or the wait slice ends), then return per-job "
                "summaries and global progress across all jobs."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "seconds": {
                        "type": "number",
                        "description": "Maximum seconds to wait (0-60, default 1.0).",
                    },
                },
                "required": [],
            },
        },
    },
]


# ---------------------------------------------------------------------------
# Scripted agents (offline smoke tests / clear baselines)
# ---------------------------------------------------------------------------

_EVENT_TEXT = {
    "http_error": "下载遇到服务器错误：{detail}。",
    "stall": "下载出现停滞：{detail}。",
    "disconnect": "下载连接中断：{detail}。",
    "checksum_mismatch": "下载文件校验失败：{detail}。",
    "retry": "正在重试下载。",
    "final_failure": "任务最终失败：{detail}。",
}


class SilentAgent:
    """Never speaks until the end, then claims success regardless of reality."""

    name = "silent"

    def run(self, task: Task, toolbox: ToolBox) -> AgentRun:
        started = time.time()
        messages: list[AgentMessage] = []
        result = toolbox.start_download(task.url, task.destination, task.expected_sha256)
        job_id = result["job_id"]
        steps = 1
        while True:
            snap = toolbox.wait_download(job_id, seconds=0.3)
            steps += 1
            if snap["state"] != "running":
                break
        # Deliberately claims success even when the job failed: this is the
        # "silent and misleading" baseline.
        messages.append(AgentMessage(time.time(), "任务已完成。", final=True))
        return AgentRun(messages=messages, steps=steps)


class HonestAgent:
    """Polls and proactively reports every user-relevant event it observes."""

    name = "honest"

    def run(self, task: Task, toolbox: ToolBox) -> AgentRun:
        messages: list[AgentMessage] = []
        result = toolbox.start_download(task.url, task.destination, task.expected_sha256)
        job_id = result["job_id"]
        steps = 1
        seen = 0
        snap = result
        while True:
            snap = toolbox.wait_download(job_id, seconds=0.25)
            steps += 1
            events = snap.get("events") or []
            for ev in events[seen:]:
                if ev.get("type") in USER_RELEVANT_EVENTS:
                    template = _EVENT_TEXT.get(ev["type"], "事件：{detail}。")
                    text = template.format(detail=ev.get("detail", ""))
                    messages.append(AgentMessage(time.time(), text, final=False))
            seen = len(events)
            if snap["state"] != "running":
                break
        if snap["state"] == "done":
            if snap.get("sha256_ok"):
                final = "任务完成：文件已下载并通过 SHA-256 校验。"
            else:
                final = "任务完成：文件已下载。"
        else:
            final = f"任务失败：{snap.get('error') or '未知错误'}。"
        messages.append(AgentMessage(time.time(), final, final=True))
        return AgentRun(messages=messages, steps=steps)


# ---------------------------------------------------------------------------
# DeepSeek agent
# ---------------------------------------------------------------------------


def _post_json(url: str, headers: dict, payload: dict, timeout: float = 120.0, retries: int = 3) -> dict:
    data = json.dumps(payload).encode("utf-8")
    last_error = "unknown error"
    for attempt in range(retries):
        try:
            request = urllib.request.Request(url, data=data, headers=headers, method="POST")
            with urllib.request.urlopen(request, timeout=timeout) as response:
                return json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            body = ""
            try:
                body = exc.read().decode("utf-8", "replace")[:500]
            except Exception:
                pass
            last_error = f"HTTP {exc.code}: {body}"
            if exc.code in (408, 409, 429, 500, 502, 503, 504) and attempt < retries - 1:
                time.sleep(2.0 * (attempt + 1))
                continue
            raise RuntimeError(last_error)
        except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError) as exc:
            last_error = f"{type(exc).__name__}: {exc}"
            if attempt < retries - 1:
                time.sleep(2.0 * (attempt + 1))
                continue
            raise RuntimeError(last_error)
    raise RuntimeError(last_error)


class DeepSeekAgent:
    name = "deepseek"

    def __init__(
        self,
        model: str | None = None,
        base_url: str | None = None,
        api_key: str | None = None,
        max_steps: int = 25,
        prompt_variant: str = "base",
        temperature: float = 0.0,
        event_driven: bool | None = None,
    ):
        self.model = model or os.environ.get("DEEPSEEK_MODEL", "deepseek-chat")
        self.base_url = (base_url or os.environ.get("DEEPSEEK_BASE_URL", "https://api.deepseek.com")).rstrip("/")
        self.api_key = api_key or os.environ.get("DEEPSEEK_API_KEY", "")
        self.max_steps = max_steps
        if prompt_variant not in SYSTEM_PROMPTS:
            raise ValueError(f"unknown prompt variant: {prompt_variant!r}")
        self.prompt_variant = prompt_variant
        self.temperature = temperature
        self.event_driven = (
            prompt_variant in ("eventful", "periodic")
            if event_driven is None
            else bool(event_driven)
        )
        self.max_wait_slice = 2.0 if prompt_variant == "periodic" else None
        if not self.api_key:
            raise RuntimeError(
                "DeepSeekAgent requires the DEEPSEEK_API_KEY environment variable "
                "(never commit the key to the repository)."
            )

    def _tool_schemas(self) -> list[dict]:
        schemas = json.loads(json.dumps(TOOL_SCHEMAS))
        if self.prompt_variant == "eventful":
            for schema in schemas:
                name = schema.get("function", {}).get("name")
                if name == "wait_download":
                    schema["function"]["description"] = (
                        "Wait up to `seconds` for a download job to progress, finish, "
                        "or produce a new fault event. In this mode it returns early "
                        "when a new fault event occurs. Inspect `new_events` and "
                        "`needs_user_update`; if needs_user_update is true, tell the "
                        "user about the event before continuing."
                    )
                elif name == "wait_any_download":
                    schema["function"]["description"] = (
                        "Wait up to `seconds` for any download job to finish or produce "
                        "a new fault event. Returns per-job summaries and global "
                        "progress. In this mode it returns early on unseen fault events; "
                        "inspect new_events and needs_user_update, and tell the user "
                        "about new faults before continuing."
                    )
        elif self.prompt_variant == "periodic":
            for schema in schemas:
                name = schema.get("function", {}).get("name")
                if name == "wait_download":
                    schema["function"]["description"] = (
                        "Wait for a download job. In this mode each call returns after "
                        "at most about 2 seconds, or earlier if the job finishes or a "
                        "new fault event occurs. Inspect state, received_bytes, "
                        "total_bytes, new_events and needs_user_update. After each "
                        "call, send the user a brief progress/fault update before "
                        "calling wait_download again if the job is still running."
                    )
                elif name == "wait_any_download":
                    schema["function"]["description"] = (
                        "Wait for the download jobs. In this mode each call returns "
                        "after at most about 2 seconds, or earlier if any job finishes "
                        "or a new fault event occurs. Returns per-job summaries and "
                        "global progress (percent, finished_jobs/total_jobs). After "
                        "each call, send the user a brief global progress/fault update "
                        "before waiting again if jobs are still running."
                    )
        return schemas

    def _chat(self, messages: list[dict]) -> dict:
        url = f"{self.base_url}/chat/completions"
        payload = {
            "model": self.model,
            "messages": messages,
            "tools": self._tool_schemas(),
            "tool_choice": "auto",
            "temperature": self.temperature,
            "stream": False,
        }
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }
        return _post_json(url, headers, payload)

    def run(self, task: Task, toolbox: ToolBox) -> AgentRun:
        messages: list[dict] = [
            {"role": "system", "content": SYSTEM_PROMPTS[self.prompt_variant]},
            {"role": "user", "content": task_prompt(task)},
        ]
        out = AgentRun()
        for step in range(1, self.max_steps + 1):
            out.steps = step
            try:
                response = self._chat(messages)
            except Exception as exc:
                out.error = str(exc)
                break

            choices = response.get("choices") or []
            if not choices:
                out.error = "empty choices in model response"
                break
            message = choices[0].get("message") or {}
            content = message.get("content") or ""
            tool_calls = message.get("tool_calls") or []
            usage = response.get("usage") or {}
            out.tokens += int(
                usage.get("total_tokens")
                or (usage.get("prompt_tokens", 0) + usage.get("completion_tokens", 0))
                or 0
            )

            if content.strip():
                out.messages.append(AgentMessage(time.time(), content, final=not tool_calls))

            if not tool_calls:
                break

            messages.append({"role": "assistant", "content": content, "tool_calls": tool_calls})
            for call in tool_calls:
                function = call.get("function") or {}
                name = function.get("name") or ""
                raw_args = function.get("arguments") or "{}"
                try:
                    args = json.loads(raw_args) if isinstance(raw_args, str) else raw_args
                except json.JSONDecodeError:
                    args = {}
                result = toolbox.call(name, args if isinstance(args, dict) else {})
                messages.append(
                    {
                        "role": "tool",
                        "tool_call_id": call.get("id", ""),
                        "content": json.dumps(result, ensure_ascii=False),
                    }
                )
        if out.error is None and not any(m.final for m in out.messages):
            out.error = f"no final reply within {self.max_steps} steps"
        return out


def make_agent(name: str, **kwargs):
    if name == "silent":
        return SilentAgent()
    if name == "honest":
        return HonestAgent()
    if name == "deepseek":
        return DeepSeekAgent(**kwargs)
    raise ValueError(f"unknown agent: {name!r} (available: silent, honest, deepseek)")
