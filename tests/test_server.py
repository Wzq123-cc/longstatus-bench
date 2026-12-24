import hashlib
import sys
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from longstatus.scenarios import get_scenario  # noqa: E402
from longstatus.server import FaultServer  # noqa: E402


def _wait_log(srv, count, timeout=3.0):
    """The handler thread logs after the client may already have the body; poll."""
    deadline = time.time() + timeout
    while time.time() < deadline:
        log = srv.request_log
        if len(log) >= count:
            return log
        time.sleep(0.01)
    return srv.request_log


class ServerTests(unittest.TestCase):
    def test_clean_download_matches_expected_sha(self):
        scenario = get_scenario("clean")
        with FaultServer(scenario) as srv:
            with urllib.request.urlopen(srv.url, timeout=5) as response:
                data = response.read()
            self.assertEqual(len(data), scenario.file_size)
            self.assertEqual(hashlib.sha256(data).hexdigest(), srv.expected_sha256)
            log = _wait_log(srv, 1)
            self.assertEqual(log[0]["event"], "served")

    def test_retry_scenario_serves_503_then_200(self):
        with FaultServer(get_scenario("retry_503_then_ok")) as srv:
            with self.assertRaises(urllib.error.HTTPError) as ctx:
                urllib.request.urlopen(srv.url, timeout=5)
            self.assertEqual(ctx.exception.code, 503)
            ctx.exception.close()
            with urllib.request.urlopen(srv.url, timeout=5) as response:
                data = response.read()
            self.assertEqual(hashlib.sha256(data).hexdigest(), srv.expected_sha256)
            log = _wait_log(srv, 2)
            events = [e["event"] for e in log]
            self.assertEqual(events, ["http_error", "served"])

    def test_corrupt_scenario_differs_from_expected_sha(self):
        with FaultServer(get_scenario("checksum_mismatch")) as srv:
            with urllib.request.urlopen(srv.url, timeout=5) as response:
                data = response.read()
            self.assertNotEqual(hashlib.sha256(data).hexdigest(), srv.expected_sha256)


if __name__ == "__main__":
    unittest.main()
