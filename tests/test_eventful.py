import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from longstatus.scenarios import get_scenario  # noqa: E402
from longstatus.server import FaultServer  # noqa: E402
from longstatus.tools import ToolBox  # noqa: E402


class EventDrivenWaitTests(unittest.TestCase):
    def test_wait_returns_early_on_fault_event(self):
        scenario = get_scenario("retry_503_then_ok")
        with tempfile.TemporaryDirectory() as tmp, FaultServer(scenario) as srv:
            destination = str(Path(tmp) / "dataset.bin")
            toolbox = ToolBox(max_attempts=scenario.max_attempts, event_driven=True)
            result = toolbox.start_download(srv.url, destination, srv.expected_sha256)
            job_id = result["job_id"]
            # First wait should return quickly on the HTTP 503, before the job finishes.
            snapshot = toolbox.wait_download(job_id, seconds=5)
            self.assertTrue(snapshot["needs_user_update"])
            self.assertTrue(any(e["type"] == "http_error" for e in snapshot["new_events"]))
            self.assertEqual(snapshot["state"], "running")

            # Keep waiting until the job finishes.
            for _ in range(50):
                if snapshot["state"] != "running":
                    break
                snapshot = toolbox.wait_download(job_id, seconds=2)
            self.assertEqual(snapshot["state"], "done")
            self.assertTrue(snapshot["sha256_ok"])
            toolbox.wait_all(timeout=5)

    def test_baseline_wait_has_no_event_driven_fields(self):
        scenario = get_scenario("clean")
        with tempfile.TemporaryDirectory() as tmp, FaultServer(scenario) as srv:
            destination = str(Path(tmp) / "dataset.bin")
            toolbox = ToolBox(max_attempts=scenario.max_attempts, event_driven=False)
            result = toolbox.start_download(srv.url, destination, srv.expected_sha256)
            snapshot = toolbox.wait_download(result["job_id"], seconds=5)
            self.assertNotIn("needs_user_update", snapshot)
            self.assertNotIn("new_events", snapshot)
            toolbox.wait_all(timeout=5)


if __name__ == "__main__":
    unittest.main()
