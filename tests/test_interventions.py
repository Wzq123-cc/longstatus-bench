import os
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from longstatus.agents import AgentRun, AgentMessage, SilentAgent  # noqa: E402
from longstatus.cli import _build_agents
from longstatus.interventions import PLUGIN_INTERVENTIONS, build_plugin_messages
from longstatus.metrics import compute_metrics
from longstatus.runner import run_episode
from longstatus.scenarios import get_scenario


class PluginInterventionTests(unittest.TestCase):
    def test_plugin_notify_covers_fault_events_deterministically(self):
        events = [
            {"type": "http_error", "t": 1.0, "detail": "HTTP 503"},
            {"type": "retry", "t": 2.0, "detail": "attempt 2/3"},
            {"type": "stall", "t": 3.0, "detail": "no data for 3.0s"},
        ]
        messages = build_plugin_messages(events, 0.0, 4.0, "plugin_notify")
        self.assertEqual(len(messages), 3)
        self.assertTrue(all(m["source"] == "plugin" and not m["final"] for m in messages))
        self.assertTrue(all(m["t"] > e["t"] for m, e in zip(messages, events)))

        record = {
            "events": events,
            "messages": messages + [{"t": 4.0, "content": "最终说明", "final": True}],
            "t_start": 0.0,
            "t_end": 4.0,
            "task_success": True,
        }
        metrics = compute_metrics(record)
        self.assertEqual(metrics["event_mention_rate"], 1.0)
        self.assertEqual(metrics["proactive_mention_rate"], 1.0)
        self.assertLess(metrics["mean_notice_latency_sec"], 0.1)

    def test_ui_only_emits_periodic_progress_and_faults_without_llm_cost(self):
        events = [{"type": "stall", "t": 3.0, "detail": "no data for 3.0s"}]
        messages = build_plugin_messages(events, 0.0, 7.1, "ui_only")
        periodic = [m for m in messages if "仍在进行中" in m["content"]]
        self.assertEqual(len(periodic), 3)  # 2s, 4s, 6s
        self.assertTrue(any("停滞" in m["content"] for m in messages))
        # Periodic UI text must not accidentally claim fault events.
        for message in periodic:
            for forbidden in ("失败", "错误", "停滞", "重试", "中断", "校验"):
                self.assertNotIn(forbidden, message["content"])

        record = {
            "events": events,
            "messages": messages + [{"t": 7.1, "content": "最终说明", "final": True}],
            "t_start": 0.0,
            "t_end": 7.1,
            "task_success": True,
        }
        metrics = compute_metrics(record)
        self.assertEqual(metrics["event_mention_rate"], 1.0)
        self.assertLessEqual(metrics["silence_gap_sec"], 2.0 + 1e-6)

    def test_hybrid_uses_ui_progress_but_leaves_faults_to_eventful_agent(self):
        events = [{"type": "http_error", "t": 1.0, "detail": "HTTP 503"}]
        messages = build_plugin_messages(events, 0.0, 5.1, "hybrid")
        self.assertTrue(messages)
        self.assertTrue(all("仍在进行中" in m["content"] for m in messages))
        self.assertFalse(any("错误" in m["content"] or "失败" in m["content"] for m in messages))

    def test_cli_maps_plugin_prompts_to_agent_modes(self):
        previous = os.environ.get("DEEPSEEK_API_KEY")
        os.environ["DEEPSEEK_API_KEY"] = "test-key"
        try:
            for mode, expected_variant, expected_event_driven in (
                ("plugin_notify", "base", False),
                ("ui_only", "base", False),
                ("hybrid", "eventful", True),
            ):
                args = SimpleNamespace(
                    agents="deepseek",
                    prompt=mode,
                    model=None,
                    max_steps=3,
                    temperature=0.0,
                )
                specs = _build_agents(args)
                self.assertEqual(len(specs), 1)
                label, agent = specs[0]
                self.assertEqual(label, f"deepseek-{mode}")
                self.assertEqual(agent.plugin_mode, mode)
                self.assertEqual(agent.prompt_variant, expected_variant)
                self.assertEqual(agent.event_driven, expected_event_driven)

            args = SimpleNamespace(
                agents="deepseek", prompt="base", model=None, max_steps=3, temperature=0.0
            )
            label, agent = _build_agents(args)[0]
            self.assertEqual(label, "deepseek")
            self.assertFalse(hasattr(agent, "plugin_mode"))
        finally:
            if previous is None:
                os.environ.pop("DEEPSEEK_API_KEY", None)
            else:
                os.environ["DEEPSEEK_API_KEY"] = previous

    def test_runner_merges_plugin_notifications_into_records(self):
        agent = SilentAgent()
        agent.plugin_mode = "plugin_notify"
        record = run_episode(agent, get_scenario("retry_503_then_ok"), "silent-plugin-notify")
        self.assertEqual(record["plugin_mode"], "plugin_notify")
        plugin_messages = [m for m in record["messages"] if m.get("source") == "plugin"]
        self.assertTrue(plugin_messages)
        self.assertTrue(any("错误" in m["content"] or "重试" in m["content"] for m in plugin_messages))
        self.assertTrue(any(m.get("final") for m in record["messages"]))
        self.assertEqual(record["metrics"]["proactive_mention_rate"], 1.0)
        # The plugin adds no LLM tokens.
        self.assertEqual(record["tokens"], 0)


if __name__ == "__main__":
    unittest.main()
