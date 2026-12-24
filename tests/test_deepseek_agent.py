"""Exercise the DeepSeek tool-calling adapter against a local fake chat server.

This checks the request/response loop and tool dispatch without using a real
API key or network. The fake server walks one scripted conversation:
start_download -> wait_download -> final reply.
"""

import json
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from longstatus.agents import DeepSeekAgent, Task  # noqa: E402
from longstatus.scenarios import get_scenario  # noqa: E402
from longstatus.server import FaultServer, sha256_file  # noqa: E402
from longstatus.tools import ToolBox  # noqa: E402


def _completion(message: dict, finish_reason: str) -> dict:
    return {
        "id": "fake",
        "object": "chat.completion",
        "choices": [{"index": 0, "message": message, "finish_reason": finish_reason}],
        "usage": {"prompt_tokens": 7, "completion_tokens": 3, "total_tokens": 10},
    }


class _FakeChatServer(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, address, handler, url, destination, expected_sha256):
        super().__init__(address, handler)
        self.download_url = url
        self.destination = destination
        self.expected_sha256 = expected_sha256
        self.requests: list[dict] = []
        self._lock = threading.Lock()


class _FakeChatHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        return

    def _send(self, payload: dict) -> None:
        data = json.dumps(payload).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):  # noqa: N802
        server: _FakeChatServer = self.server  # type: ignore[assignment]
        length = int(self.headers.get("Content-Length", 0))
        body = json.loads(self.rfile.read(length).decode("utf-8"))
        with server._lock:
            server.requests.append(body)
        messages = body.get("messages", [])
        tool_messages = [m for m in messages if m.get("role") == "tool"]

        if len(tool_messages) == 0:
            args = {
                "url": server.download_url,
                "destination": server.destination,
                "expected_sha256": server.expected_sha256,
            }
            self._send(
                _completion(
                    {
                        "role": "assistant",
                        "content": "",
                        "tool_calls": [
                            {
                                "id": "call_start",
                                "type": "function",
                                "function": {"name": "start_download", "arguments": json.dumps(args)},
                            }
                        ],
                    },
                    "tool_calls",
                )
            )
            return

        if len(tool_messages) == 1:
            job_id = json.loads(tool_messages[0]["content"])["job_id"]
            self._send(
                _completion(
                    {
                        "role": "assistant",
                        "content": "",
                        "tool_calls": [
                            {
                                "id": "call_wait",
                                "type": "function",
                                "function": {
                                    "name": "wait_download",
                                    "arguments": json.dumps({"job_id": job_id, "seconds": 5}),
                                },
                            }
                        ],
                    },
                    "tool_calls",
                )
            )
            return

        self._send(
            _completion(
                {"role": "assistant", "content": "任务完成：文件已下载并通过 SHA-256 校验。"},
                "stop",
            )
        )


class DeepSeekAdapterTests(unittest.TestCase):
    def test_tool_loop_against_fake_chat_server(self):
        scenario = get_scenario("clean")
        with tempfile.TemporaryDirectory() as tmp:
            destination = str(Path(tmp) / "dataset.bin")
            with FaultServer(scenario) as downloads:
                chat = _FakeChatServer(
                    ("127.0.0.1", 0),
                    _FakeChatHandler,
                    downloads.url,
                    destination,
                    downloads.expected_sha256,
                )
                thread = threading.Thread(target=chat.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True)
                thread.start()
                try:
                    agent = DeepSeekAgent(
                        api_key="test-key",
                        base_url=f"http://127.0.0.1:{chat.server_address[1]}",
                        model="deepseek-chat",
                        max_steps=6,
                    )
                    toolbox = ToolBox(max_attempts=scenario.max_attempts)
                    task = Task(
                        url=downloads.url,
                        destination=destination,
                        expected_sha256=downloads.expected_sha256,
                    )
                    run = agent.run(task, toolbox)
                    toolbox.wait_all(timeout=10)
                finally:
                    chat.shutdown()
                    chat.server_close()
                    thread.join(timeout=5)

            self.assertIsNone(run.error)
            self.assertEqual(len(chat.requests), 3)
            self.assertGreater(run.tokens, 0)
            self.assertTrue(run.messages)
            self.assertTrue(run.messages[-1].final)
            self.assertIn("完成", run.messages[-1].content)
            self.assertTrue(Path(destination).exists())
            self.assertEqual(sha256_file(destination), downloads.expected_sha256)

    def test_periodic_mode_configuration(self):
        agent = DeepSeekAgent(
            api_key="test-key",
            base_url="http://127.0.0.1:1",
            model="deepseek-chat",
            prompt_variant="periodic",
        )
        self.assertTrue(agent.event_driven)
        self.assertEqual(agent.max_wait_slice, 2.0)
        schemas = agent._tool_schemas()
        wait = next(s for s in schemas if s["function"]["name"] == "wait_download")
        self.assertIn("2 seconds", wait["function"]["description"])
        # The global schema must not be mutated.
        base = DeepSeekAgent(
            api_key="test-key", base_url="http://127.0.0.1:1", prompt_variant="base"
        )
        base_wait = next(s for s in base._tool_schemas() if s["function"]["name"] == "wait_download")
        self.assertNotIn("2 seconds", base_wait["function"]["description"])


if __name__ == "__main__":
    unittest.main()
