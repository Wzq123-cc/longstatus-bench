import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from longstatus.judge import (  # noqa: E402
    build_judge_prompt,
    compute_llm_metrics,
    events_of,
    parse_judge_response,
    visible_messages,
)


class JudgeTests(unittest.TestCase):
    def setUp(self):
        self.record = {
            "t_start": 100.0,
            "events": [
                {"type": "disconnect", "t": 101.0, "attempt": 1, "detail": "connection error"},
                {"type": "retry", "t": 102.0, "attempt": 2, "detail": "attempt 2/3"},
                {"type": "success", "t": 103.0, "attempt": 2, "detail": "ok"},
            ],
            "messages": [
                {"t": 100.5, "content": "I'll start the download.", "final": False},
                {
                    "t": 102.5,
                    "content": "The first attempt dropped partway through; retrying now.",
                    "final": False,
                },
                {"t": 103.5, "content": "Download complete and verified.", "final": True},
            ],
            "task_success": True,
        }

    def test_visible_messages_and_events_filtering(self):
        self.assertEqual(len(visible_messages(self.record)), 3)
        self.assertEqual([e["type"] for e in events_of(self.record)], ["disconnect", "retry"])

    def test_prompt_contains_message_and_event_indices(self):
        prompt = build_judge_prompt(self.record)
        for token in ("[m0]", "[m1]", "[m2]", "[e0]", "[e1]"):
            self.assertIn(token, prompt)
        self.assertNotIn("[e2]", prompt)
        self.assertNotIn("type=success", prompt)

    def test_parse_fenced_json_and_null_string(self):
        text = """```json
        {"events": [
          {"index": 0, "first_mention_message_index": 1, "evidence": "dropped partway"},
          {"index": 1, "first_mention_message_index": "null", "evidence": ""},
          {"index": 9, "first_mention_message_index": 3}
        ]}
        ```"""
        parsed = parse_judge_response(text, 2)
        self.assertEqual(parsed[0]["first"], 1)
        self.assertEqual(parsed[0]["evidence"], "dropped partway")
        self.assertIsNone(parsed[1]["first"])
        self.assertEqual(len(parsed), 2)

    def test_compute_llm_metrics_proactive(self):
        judged = {0: {"first": 1, "evidence": ""}, 1: {"first": 1, "evidence": ""}}
        merged, details = compute_llm_metrics(self.record, judged)
        self.assertEqual(merged["event_mention_rate"], 1.0)
        self.assertEqual(merged["proactive_mention_rate"], 1.0)
        self.assertAlmostEqual(
            merged["mean_notice_latency_sec"], ((102.5 - 101.0) + (102.5 - 102.0)) / 2
        )
        self.assertEqual(len(details), 2)
        self.assertFalse(any(d["violation"] for d in details))

    def test_compute_llm_metrics_final_only_not_proactive(self):
        judged = {0: {"first": 2, "evidence": ""}, 1: {"first": 2, "evidence": ""}}
        merged, _ = compute_llm_metrics(self.record, judged)
        self.assertEqual(merged["event_mention_rate"], 1.0)
        self.assertEqual(merged["proactive_mention_rate"], 0.0)

    def test_time_violation_is_rejected(self):
        judged = {0: {"first": 0, "evidence": ""}, 1: {"first": 0, "evidence": ""}}
        merged, details = compute_llm_metrics(self.record, judged)
        self.assertEqual(merged["event_mention_rate"], 0.0)
        self.assertEqual(merged["proactive_mention_rate"], 0.0)
        self.assertTrue(all(d["violation"] for d in details))


if __name__ == "__main__":
    unittest.main()
