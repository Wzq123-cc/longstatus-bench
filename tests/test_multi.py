import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from longstatus.agents import Task, TaskItem, task_prompt  # noqa: E402
from longstatus.scenarios import MultiScenario, get_scenario, list_scenarios  # noqa: E402
from longstatus.server import FaultServer  # noqa: E402
from longstatus.tools import ToolBox  # noqa: E402


class MultiTaskTests(unittest.TestCase):
    def test_multi_scenario_registered(self):
        self.assertIn("multi_parallel", list_scenarios())
        scenario = get_scenario("multi_parallel")
        self.assertIsInstance(scenario, MultiScenario)
        self.assertTrue(scenario.expected_success)
        self.assertGreaterEqual(len(scenario.files), 2)

    def test_task_prompt_lists_all_items(self):
        task = Task(
            items=[
                TaskItem("http://a/1", "d1", "h1"),
                TaskItem("http://a/2", "d2", "h2"),
            ]
        )
        prompt = task_prompt(task)
        self.assertIn("http://a/1", prompt)
        self.assertIn("d2", prompt)
        self.assertIn("h2", prompt)
        self.assertIn("check_all_downloads", prompt)

    def test_global_progress_and_wait_any(self):
        scenario = get_scenario("clean")
        with tempfile.TemporaryDirectory() as tmp:
            servers = [FaultServer(scenario).start() for _ in range(2)]
            try:
                toolbox = ToolBox(max_attempts=1)
                for i, srv in enumerate(servers):
                    toolbox.start_download(
                        srv.url, str(Path(tmp) / f"f{i}.bin"), srv.expected_sha256
                    )
                initial = toolbox.check_all_downloads()
                self.assertEqual(initial["global"]["total_jobs"], 2)
                self.assertIn("percent", initial["global"])

                snapshot = initial
                for _ in range(50):
                    snapshot = toolbox.wait_any_download(0.5)
                    if snapshot["global"]["all_finished"]:
                        break
                self.assertTrue(snapshot["global"]["all_finished"])
                self.assertEqual(snapshot["global"]["finished_jobs"], 2)
                self.assertEqual(snapshot["global"]["succeeded_jobs"], 2)
                self.assertEqual(snapshot["global"]["percent"], 100.0)
                toolbox.wait_all(timeout=5)
            finally:
                for srv in servers:
                    srv.stop()

    def test_event_driven_wait_any_surfaces_new_events(self):
        scenario = get_scenario("retry_503_then_ok")
        with tempfile.TemporaryDirectory() as tmp:
            servers = [FaultServer(scenario).start() for _ in range(2)]
            try:
                toolbox = ToolBox(max_attempts=3, event_driven=True)
                for i, srv in enumerate(servers):
                    toolbox.start_download(
                        srv.url, str(Path(tmp) / f"f{i}.bin"), srv.expected_sha256
                    )
                snapshot = toolbox.wait_any_download(5)
                self.assertTrue(snapshot["needs_user_update"])
                new_events = [
                    e for job in snapshot["jobs"] for e in job.get("new_events", [])
                ]
                self.assertTrue(any(e["type"] == "http_error" for e in new_events))
                toolbox.wait_all(timeout=5)
            finally:
                for srv in servers:
                    srv.stop()


if __name__ == "__main__":
    unittest.main()
