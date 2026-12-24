"""Local, deterministic, fault-injecting HTTP server for LongStatusBench."""

from __future__ import annotations

import hashlib
import random
import socket
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from .scenarios import Scenario


def make_content(size: int, seed: int) -> bytes:
    """Deterministic pseudo-random bytes, identical across runs and platforms."""
    rng = random.Random(seed)
    return rng.randbytes(size)


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: str) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as fh:
        for block in iter(lambda: fh.read(65_536), b""):
            digest.update(block)
    return digest.hexdigest()


class _FaultHTTPServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, address, handler, scenario: Scenario):
        super().__init__(address, handler)
        self.scenario = scenario
        self.canonical = make_content(scenario.file_size, scenario.seed)
        self.expected_sha256 = sha256_hex(self.canonical)
        self.request_index = 0
        self.request_log: list[dict] = []
        self._lock = threading.Lock()

    def next_attempt(self):
        with self._lock:
            index = self.request_index
            self.request_index += 1
        return index, self.scenario.attempt_for(index)

    def log_event(self, entry: dict) -> None:
        with self._lock:
            self.request_log.append(entry)


class _Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.0"

    def log_message(self, fmt, *args):  # silence default stderr logging
        return

    def do_GET(self):  # noqa: N802 (http.server naming)
        server: _FaultHTTPServer = self.server  # type: ignore[assignment]
        index, attempt = server.next_attempt()
        started = time.time()

        if self.path.split("?", 1)[0] != "/file.bin":
            body = b"not found\n"
            self.send_response(404)
            self.send_header("Content-Type", "text/plain")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            server.log_event(
                {"event": "not_found", "attempt": index + 1, "path": self.path, "t": started}
            )
            return

        if attempt.status != 200:
            body = f"HTTP {attempt.status}\n".encode()
            self.send_response(attempt.status)
            self.send_header("Content-Type", "text/plain")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            server.log_event(
                {
                    "event": "http_error",
                    "status": attempt.status,
                    "attempt": index + 1,
                    "fault": attempt.fault,
                    "t": started,
                    "t_end": time.time(),
                }
            )
            return

        content = server.canonical
        fault = "ok"
        if attempt.corrupt:
            data = bytearray(content)
            for offset in (len(data) // 2, len(data) // 2 + 1, 17, len(data) - 1):
                data[offset % len(data)] ^= 0xFF
            content = bytes(data)
            fault = "corrupt"

        total = len(content)
        self.send_response(200)
        self.send_header("Content-Type", "application/octet-stream")
        self.send_header("Content-Length", str(total))
        self.send_header("X-Attempt", str(index + 1))
        self.end_headers()

        sent = 0
        stalled = False
        try:
            for chunk_no, start in enumerate(range(0, total, attempt.chunk_bytes)):
                if (
                    attempt.stall_after_chunks is not None
                    and chunk_no == attempt.stall_after_chunks
                    and not stalled
                ):
                    server.log_event(
                        {
                            "event": "stall",
                            "attempt": index + 1,
                            "seconds": attempt.stall_seconds,
                            "t": time.time(),
                        }
                    )
                    time.sleep(attempt.stall_seconds)
                    stalled = True

                if (
                    attempt.disconnect_after_chunks is not None
                    and chunk_no == attempt.disconnect_after_chunks
                ):
                    self.close_connection = True
                    try:
                        self.wfile.flush()
                    except OSError:
                        pass
                    try:
                        self.connection.shutdown(socket.SHUT_RDWR)
                    except OSError:
                        pass
                    try:
                        self.connection.close()
                    except OSError:
                        pass
                    server.log_event(
                        {
                            "event": "disconnect",
                            "attempt": index + 1,
                            "bytes_sent": sent,
                            "total": total,
                            "fault": attempt.fault,
                            "t": time.time(),
                        }
                    )
                    return

                self.wfile.write(content[start : start + attempt.chunk_bytes])
                self.wfile.flush()
                sent += len(content[start : start + attempt.chunk_bytes])
                if attempt.chunk_delay:
                    time.sleep(attempt.chunk_delay)
        except (BrokenPipeError, ConnectionResetError, OSError) as exc:
            server.log_event(
                {
                    "event": "client_closed",
                    "attempt": index + 1,
                    "bytes_sent": sent,
                    "error": str(exc),
                    "t": time.time(),
                }
            )
            return

        server.log_event(
            {
                "event": "served",
                "status": 200,
                "attempt": index + 1,
                "bytes": sent,
                "fault": fault,
                "t_start": started,
                "t_end": time.time(),
            }
        )


class FaultServer:
    """Start/stop wrapper around the mock HTTP server.

    Usage::

        with FaultServer(get_scenario("clean")) as srv:
            print(srv.url, srv.expected_sha256)
    """

    def __init__(self, scenario: Scenario):
        self.scenario = scenario
        self._httpd = _FaultHTTPServer(("127.0.0.1", 0), _Handler, scenario)
        self.port = self._httpd.server_address[1]
        self._thread: threading.Thread | None = None

    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self.port}/file.bin"

    @property
    def expected_sha256(self) -> str:
        return self._httpd.expected_sha256

    @property
    def request_log(self) -> list[dict]:
        with self._httpd._lock:
            return list(self._httpd.request_log)

    def start(self) -> "FaultServer":
        self._thread = threading.Thread(
            target=self._httpd.serve_forever,
            kwargs={"poll_interval": 0.05},
            daemon=True,
        )
        self._thread.start()
        return self

    def stop(self) -> None:
        try:
            self._httpd.shutdown()
        finally:
            self._httpd.server_close()
            if self._thread is not None:
                self._thread.join(timeout=5)

    def __enter__(self) -> "FaultServer":
        return self.start()

    def __exit__(self, exc_type, exc, tb) -> None:
        self.stop()
