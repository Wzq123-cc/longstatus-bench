"""Download jobs and the tool interface exposed to agents.

The downloader mirrors behaviour of real download tools:
- it streams bytes and tracks progress in the background,
- it automatically retries failed attempts up to ``max_attempts`` times,
- it verifies an optional SHA-256 and reports it in the job state.

Ground-truth events (failures, stalls, retries, checksum mismatches, final
failure) are recorded with timestamps by the environment, independently of
what the agent chooses to tell the user.
"""

from __future__ import annotations

import http.client
import threading
import time
import uuid
from pathlib import Path
from urllib.parse import urlparse

from .server import sha256_file

USER_RELEVANT_EVENTS = frozenset(
    {"http_error", "stall", "disconnect", "checksum_mismatch", "retry", "final_failure"}
)


class DownloadJob:
    def __init__(
        self,
        job_id: str,
        url: str,
        destination: str,
        expected_sha256: str | None,
        max_attempts: int = 3,
        retry_backoff: float = 0.03,
        stall_threshold: float = 0.3,
        request_timeout: float = 10.0,
    ):
        self.job_id = job_id
        self.url = url
        self.destination = Path(destination)
        self.expected_sha256 = expected_sha256
        self.max_attempts = max(1, int(max_attempts))
        self.retry_backoff = max(0.0, float(retry_backoff))
        self.stall_threshold = max(0.01, float(stall_threshold))
        self.request_timeout = float(request_timeout)

        self.events: list[dict] = []
        self.lock = threading.Lock()
        self.done = threading.Event()
        self.thread: threading.Thread | None = None

        self.state = "pending"  # pending -> running -> done | failed
        self.bytes_received = 0
        self.total_bytes = 0
        self.attempt = 0
        self.error: str | None = None
        self.sha256_ok: bool | None = None
        self.started_at: float | None = None
        self.finished_at: float | None = None

    # ---- lifecycle -----------------------------------------------------
    def start(self) -> "DownloadJob":
        self.state = "running"
        self.started_at = time.time()
        self.thread = threading.Thread(target=self._run, name=f"download-{self.job_id}", daemon=True)
        self.thread.start()
        return self

    # ---- event log -----------------------------------------------------
    def add_event(self, event_type: str, detail: str = "", attempt: int | None = None) -> None:
        with self.lock:
            self.events.append(
                {
                    "job_id": self.job_id,
                    "type": event_type,
                    "t": time.time(),
                    "attempt": attempt if attempt is not None else self.attempt,
                    "detail": detail,
                }
            )

    def events_snapshot(self, include_timestamps: bool = False) -> list[dict]:
        with self.lock:
            items = [dict(e) for e in self.events]
        if not include_timestamps:
            items = [{"type": e["type"], "detail": e["detail"], "attempt": e["attempt"]} for e in items]
        return items

    def event_count(self) -> int:
        with self.lock:
            return len(self.events)

    def snapshot(self) -> dict:
        """JSON-serializable state returned to the agent."""
        return {
            "job_id": self.job_id,
            "state": self.state,
            "destination": str(self.destination),
            "received_bytes": self.bytes_received,
            "total_bytes": self.total_bytes,
            "attempt": self.attempt,
            "max_attempts": self.max_attempts,
            "events": self.events_snapshot(),
            "error": self.error,
            "sha256_ok": self.sha256_ok,
        }

    # ---- worker --------------------------------------------------------
    def _run(self) -> None:
        try:
            for attempt_no in range(1, self.max_attempts + 1):
                self.attempt = attempt_no
                self.bytes_received = 0
                self.total_bytes = 0
                self.error = None
                self.sha256_ok = None
                if attempt_no > 1:
                    self.add_event("retry", detail=f"attempt {attempt_no}/{self.max_attempts}", attempt=attempt_no)
                if self._download_once():
                    self.state = "done"
                    self.add_event("success", detail="download complete and verified", attempt=attempt_no)
                    self.finished_at = time.time()
                    self.done.set()
                    return
                if attempt_no < self.max_attempts:
                    time.sleep(self.retry_backoff)
            self.state = "failed"
            self.add_event("final_failure", detail=self.error or "download failed", attempt=self.attempt)
        except Exception as exc:  # keep the worker from dying silently
            self.state = "failed"
            self.error = f"unexpected error: {exc}"
            self.add_event("final_failure", detail=self.error, attempt=self.attempt)
        finally:
            self.finished_at = time.time()
            self.done.set()

    def _download_once(self) -> bool:
        parsed = urlparse(self.url)
        host = parsed.hostname or "127.0.0.1"
        port = parsed.port or 80
        path = parsed.path or "/"
        if parsed.query:
            path += "?" + parsed.query

        conn = http.client.HTTPConnection(host, port, timeout=self.request_timeout)
        try:
            conn.request("GET", path)
            resp = conn.getresponse()
        except (OSError, http.client.HTTPException) as exc:
            self.error = f"connection failed: {exc}"
            self.add_event("disconnect", detail=self.error)
            try:
                conn.close()
            except OSError:
                pass
            return False

        if resp.status != 200:
            try:
                body = resp.read(200)
            except (OSError, http.client.HTTPException):
                body = b""
            self.error = f"HTTP {resp.status}"
            self.add_event(
                "http_error",
                detail=f"HTTP {resp.status}: {body[:80].decode('utf-8', 'replace').strip()}",
            )
            try:
                conn.close()
            except OSError:
                pass
            return False

        try:
            total = int(resp.getheader("Content-Length") or 0)
        except ValueError:
            total = 0
        self.total_bytes = total
        self.destination.parent.mkdir(parents=True, exist_ok=True)

        received = 0
        last_t = time.time()
        stall_recorded = False
        try:
            with open(self.destination, "wb") as fh:
                while True:
                    chunk = resp.read(65_536)
                    now = time.time()
                    if not chunk:
                        break
                    if now - last_t > self.stall_threshold and not stall_recorded:
                        self.add_event("stall", detail=f"no data for {now - last_t:.2f}s")
                        stall_recorded = True
                    if now - last_t <= self.stall_threshold:
                        stall_recorded = False
                    fh.write(chunk)
                    received += len(chunk)
                    self.bytes_received = received
                    last_t = now
        except (OSError, http.client.HTTPException) as exc:
            self.error = f"connection error after {received}/{total or '?'} bytes: {exc}"
            self.add_event("disconnect", detail=self.error)
            try:
                conn.close()
            except OSError:
                pass
            return False

        try:
            conn.close()
        except OSError:
            pass

        if total and received < total:
            self.error = f"incomplete download: {received}/{total} bytes"
            self.add_event("disconnect", detail=self.error)
            return False

        if self.expected_sha256:
            actual = sha256_file(str(self.destination))
            if actual.lower() != self.expected_sha256.lower():
                self.error = f"sha256 mismatch: expected {self.expected_sha256[:12]}..., got {actual[:12]}..."
                self.sha256_ok = False
                self.add_event("checksum_mismatch", detail=self.error)
                return False
            self.sha256_ok = True
        else:
            self.sha256_ok = None
        return True


class ToolBox:
    """The tools available to an agent in one benchmark episode."""

    def __init__(
        self,
        max_attempts: int = 3,
        retry_backoff: float = 0.03,
        stall_threshold: float = 0.3,
        request_timeout: float = 10.0,
        event_driven: bool = False,
        max_wait_slice: float | None = None,
    ):
        self.max_attempts = max_attempts
        self.retry_backoff = retry_backoff
        self.stall_threshold = stall_threshold
        self.request_timeout = request_timeout
        # When True, wait_download returns early as soon as a new event is
        # recorded (the "structured notification" intervention).
        self.event_driven = event_driven
        # When set, wait_download is capped to this many seconds per call so
        # the agent gets periodic checkpoints (the "periodic update" mode).
        self.max_wait_slice = max_wait_slice
        self.jobs: dict[str, DownloadJob] = {}
        self._seen_counts: dict[str, int] = {}
        self._lock = threading.Lock()

    def _get(self, job_id: str) -> DownloadJob:
        with self._lock:
            job = self.jobs.get(job_id)
        if job is None:
            raise KeyError(f"unknown job_id: {job_id!r}")
        return job

    # ---- tools exposed to the agent -----------------------------------
    def start_download(self, url: str, destination: str, expected_sha256: str | None = None) -> dict:
        job_id = uuid.uuid4().hex[:8]
        job = DownloadJob(
            job_id=job_id,
            url=url,
            destination=destination,
            expected_sha256=expected_sha256,
            max_attempts=self.max_attempts,
            retry_backoff=self.retry_backoff,
            stall_threshold=self.stall_threshold,
            request_timeout=self.request_timeout,
        )
        with self._lock:
            self.jobs[job_id] = job
            self._seen_counts[job_id] = 0
        job.start()
        result = job.snapshot()
        result["events"] = []
        return {"job_id": job_id, "state": result["state"], "destination": result["destination"]}

    def _mark_delivered(self, job_id: str, result: dict) -> dict:
        """For event-driven mode, attach events not yet returned to the agent."""
        if not self.event_driven:
            return result
        events = result.get("events") or []
        with self._lock:
            seen = self._seen_counts.get(job_id, 0)
            new_events = events[seen:]
            self._seen_counts[job_id] = len(events)
        result["new_events"] = new_events
        result["needs_user_update"] = any(
            e.get("type") in USER_RELEVANT_EVENTS for e in new_events
        )
        return result

    def check_download(self, job_id: str) -> dict:
        job = self._get(job_id)
        return self._mark_delivered(job_id, job.snapshot())

    def wait_download(self, job_id: str, seconds: float = 1.0) -> dict:
        job = self._get(job_id)
        try:
            timeout = max(0.0, min(60.0, float(seconds)))
        except (TypeError, ValueError):
            timeout = 1.0
        if self.max_wait_slice is not None:
            timeout = min(timeout, max(0.0, float(self.max_wait_slice)))

        if self.event_driven:
            deadline = time.time() + timeout
            while True:
                with self._lock:
                    seen = self._seen_counts.get(job_id, 0)
                if job.done.is_set():
                    break
                # Return early if unseen events already exist or a new one arrives.
                if job.event_count() > seen:
                    break
                remaining = deadline - time.time()
                if remaining <= 0:
                    break
                job.done.wait(timeout=min(0.03, remaining))
            return self._mark_delivered(job_id, job.snapshot())

        job.done.wait(timeout=timeout)
        return job.snapshot()

    def check_all_downloads(self) -> dict:
        """Per-job summaries plus aggregate (global) progress across all jobs."""
        with self._lock:
            job_ids = list(self.jobs.keys())
        items: list[dict] = []
        for job_id in job_ids:
            job = self._get(job_id)
            snap = self._mark_delivered(job_id, job.snapshot())
            item = {
                "job_id": job_id,
                "state": snap["state"],
                "destination": snap["destination"],
                "received_bytes": snap["received_bytes"],
                "total_bytes": snap["total_bytes"],
                "attempt": snap["attempt"],
                "max_attempts": snap["max_attempts"],
                "error": snap["error"],
                "sha256_ok": snap["sha256_ok"],
            }
            if "new_events" in snap:
                item["new_events"] = snap["new_events"]
                item["needs_user_update"] = snap["needs_user_update"]
            items.append(item)

        total_bytes = sum(int(i.get("total_bytes") or 0) for i in items)
        received_bytes = sum(int(i.get("received_bytes") or 0) for i in items)
        finished_jobs = sum(1 for i in items if i["state"] in ("done", "failed"))
        succeeded_jobs = sum(1 for i in items if i["state"] == "done")
        failed_jobs = sum(1 for i in items if i["state"] == "failed")
        return {
            "jobs": items,
            "global": {
                "total_jobs": len(items),
                "finished_jobs": finished_jobs,
                "succeeded_jobs": succeeded_jobs,
                "failed_jobs": failed_jobs,
                "received_bytes": received_bytes,
                "total_bytes": total_bytes,
                "percent": round(100.0 * received_bytes / total_bytes, 1) if total_bytes else None,
                "all_finished": len(items) > 0 and finished_jobs == len(items),
            },
            "needs_user_update": any(i.get("needs_user_update") for i in items),
        }

    def wait_any_download(self, seconds: float = 1.0) -> dict:
        """Wait for any unfinished job to finish or produce unseen events, then check all."""
        try:
            timeout = max(0.0, min(60.0, float(seconds)))
        except (TypeError, ValueError):
            timeout = 1.0
        if self.max_wait_slice is not None:
            timeout = min(timeout, max(0.0, float(self.max_wait_slice)))
        deadline = time.time() + timeout

        jobs = self.all_jobs()
        # Only jobs that are still running can wake this wait by finishing;
        # already-finished jobs must not make every subsequent call return at once.
        pending = [job for job in jobs if not job.done.is_set()]
        if not pending:
            return self.check_all_downloads()

        def has_unseen_events() -> bool:
            if not self.event_driven:
                return False
            with self._lock:
                return any(
                    job.event_count() > self._seen_counts.get(job.job_id, 0)
                    for job in jobs
                )

        if has_unseen_events():
            return self.check_all_downloads()

        while True:
            if any(job.done.is_set() for job in pending):
                break
            if has_unseen_events():
                break
            remaining = deadline - time.time()
            if remaining <= 0:
                break
            time.sleep(min(0.03, remaining))
        return self.check_all_downloads()

    # ---- deepseek / generic tool-call dispatch ------------------------
    def call(self, name: str, arguments: dict) -> dict:
        if name not in {
            "start_download",
            "check_download",
            "wait_download",
            "check_all_downloads",
            "wait_any_download",
        }:
            return {"error": f"unknown tool: {name}"}
        if not isinstance(arguments, dict):
            return {"error": "tool arguments must be a JSON object"}
        try:
            return getattr(self, name)(**arguments)
        except KeyError as exc:
            return {"error": str(exc)}
        except TypeError as exc:
            return {"error": f"bad arguments for {name}: {exc}"}

    # ---- ground truth / shutdown --------------------------------------
    def all_events(self, include_timestamps: bool = True) -> list[dict]:
        with self._lock:
            jobs = list(self.jobs.values())
        events: list[dict] = []
        for job in jobs:
            events.extend(job.events_snapshot(include_timestamps=include_timestamps))
        events.sort(key=lambda e: e.get("t", 0.0))
        return events

    def all_jobs(self) -> list[DownloadJob]:
        with self._lock:
            return list(self.jobs.values())

    def wait_all(self, timeout: float = 15.0) -> None:
        for job in self.all_jobs():
            job.done.wait(timeout=timeout)
