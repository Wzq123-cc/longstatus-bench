"""Deterministic plugin-notification interventions for LongStatusBench.

The three plugin interventions model the behavior of the LongStatus DSH
plugin without calling an LLM for the deterministic parts:

- ``plugin_notify``: event-driven deterministic notifications for faults only.
- ``ui_only``: deterministic UI progress updates (every 2 s) plus fault
  notifications; the agent itself uses the base prompt.
- ``hybrid``: deterministic UI progress updates plus the eventful LLM agent
  for fault reporting.  Faults are reported by the LLM agent, so the plugin
  does not duplicate them.

The generated messages are timestamped from the benchmark's ground-truth event
timestamps and the run's start/end.  They are marked ``source: "plugin"`` and
are appended to the run's user-visible message stream before metrics are
computed, so the existing mention/latency/silence-gap metrics measure the whole
user-visible stream (agent text + plugin UI).
"""

from __future__ import annotations

from .tools import USER_RELEVANT_EVENTS

PLUGIN_INTERVENTIONS: dict[str, dict] = {
    "plugin_notify": {
        "faults": True,
        "periodic": False,
        "prompt_variant": "base",
        "event_driven": False,
    },
    "ui_only": {
        "faults": True,
        "periodic": True,
        "prompt_variant": "base",
        "event_driven": False,
    },
    "hybrid": {
        "faults": False,
        "periodic": True,
        "prompt_variant": "eventful",
        "event_driven": True,
    },
}

_PROGRESS_INTERVAL = 2.0
_NOTIFICATION_DELAY = 0.05

_PLUGIN_FAULT_TEXT = {
    "http_error": "LongStatus 插件：下载遇到服务器错误（{detail}）。",
    "stall": "LongStatus 插件：下载出现停滞（{detail}）。",
    "disconnect": "LongStatus 插件：下载连接中断（{detail}）。",
    "checksum_mismatch": "LongStatus 插件：下载文件校验失败（{detail}）。",
    "retry": "LongStatus 插件：正在重试下载。",
    "final_failure": "LongStatus 插件：任务最终失败（{detail}）。",
}


def build_plugin_messages(
    events: list[dict],
    t_start: float,
    t_end: float,
    plugin_mode: str,
    progress_interval: float = _PROGRESS_INTERVAL,
) -> list[dict]:
    """Build deterministic user-visible plugin messages for one episode."""
    spec = PLUGIN_INTERVENTIONS.get(plugin_mode)
    if spec is None:
        raise ValueError(f"unknown plugin intervention: {plugin_mode!r}")
    messages: list[dict] = []

    if spec["faults"]:
        for event in events:
            event_type = event.get("type")
            if event_type not in USER_RELEVANT_EVENTS:
                continue
            template = _PLUGIN_FAULT_TEXT.get(event_type, "LongStatus 插件：下载事件（{detail}）。")
            detail = str(event.get("detail", "") or "").strip()
            text = template.format(detail=detail)
            messages.append(
                {
                    "t": float(event.get("t", t_start)) + _NOTIFICATION_DELAY,
                    "content": text,
                    "final": False,
                    "source": "plugin",
                }
            )

    if spec["periodic"] and t_end > t_start and progress_interval > 0:
        tick = t_start + progress_interval
        while tick < t_end - 0.05:
            elapsed = tick - t_start
            messages.append(
                {
                    "t": tick,
                    "content": (
                        f"LongStatus 面板：下载仍在进行中（已用 {elapsed:.1f} 秒）；"
                        "请查看任务监视面板中的进度和状态。"
                    ),
                    "final": False,
                    "source": "plugin",
                }
            )
            tick += progress_interval

    messages.sort(key=lambda item: float(item["t"]))
    return messages
