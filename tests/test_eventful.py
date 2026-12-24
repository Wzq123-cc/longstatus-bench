import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from longstatus.scenarios import Attempt, Scenario, get_scenario  # noqa: E402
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

    def test_wait_slice_returns_periodic_checkpoint(self):
        scenario = Scenario(
            name="slice_test",
            description="short multi-chunk download for slice testing",
            expected_success=True,
            file_size=524_288,  # 8 chunks of 64 KiB
            max_attempts=1,
            attempts=[Attempt(chunk_bytes=65_536, chunk_delay=0.04)],
        )
        with tempfile.TemporaryDirectory() as tmp, FaultServer(scenario) as srv:
            destination = str(Path(tmp) / "dataset.bin")
            toolbox = ToolBox(max_attempts=1, event_driven=True, max_wait_slice=0.1)
            result = toolbox.start_download(srv.url, destination, srv.expected_sha256)
            job_id = result["job_id"]
            started = __import__("time").time()
            snapshot = toolbox.wait_download(job_id, seconds=5)
            elapsed = __import__("time").time() - started
            # The slice cap should return well before the ~0.32s download ends.
            self.assertLess(elapsed, 0.3)
            self.assertEqual(snapshot["state"], "running")
            self.assertFalse(snapshot["needs_user_update"])
            self.assertIn("received_bytes", snapshot)

            for _ in range(50):
                if snapshot["state"] != "running":
                    break
                snapshot = toolbox.wait_download(job_id, seconds=2)
            self.assertEqual(snapshot["state"], "done")
            self.assertTrue(snapshot["sha256_ok"])
            toolbox.wait_all(timeout=5)


if __name__ == "__main__":
    unittest.main()
