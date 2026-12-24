#!/usr/bin/env python3
"""Live local dashboard for LongStatus.

This replaces the browser-side simulation of demo/index.html with a real local
multi-stage task:

  1. environment check
  2. three real concurrent downloads from the deterministic FaultServers
     (slow_clean / slow_retry_503_then_ok / slow_stall_then_ok)
  3. preprocessing over the downloaded bytes (train/val sample construction)
  4. a tiny pure-Python logistic-regression training loop (5 epochs, 120 steps)
  5. evaluation on a held-out split (real accuracy)
  6. writing a report file

The original demo page is served at /index.html?live=1 and polls /api/state;
the frontend in live mode renders the state coming from this process.

Run:
    py scripts/live_demo.py --port 8765
Then open http://127.0.0.1:8765/
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import platform
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "src"))

from longstatus.scenarios import get_scenario  # noqa: E402
from longstatus.server import FaultServer  # noqa: E402
from longstatus.tools import ToolBox  # noqa: E402

DEMO_HTML = ROOT / "demo" / "index.html"
REPORT_PATH = ROOT / "results" / "live_report.md"
MB = 1024 * 1024

STAGE_PLANS = [
    ("env", 1, "环境准备", 1.5),
    ("download", 2, "下载实验数据集", 14.0),
    ("preprocess", 3, "数据预处理", 3.0),
    ("train", 4, "模型训练", 6.0),
    ("eval", 5, "评估验证", 2.5),
    ("report", 6, "生成报告", 1.5),
]
STAGE_ORDER = [sid for sid, _, _, _ in STAGE_PLANS]
STAGE_NAME = {sid: name for sid, _, name, _ in STAGE_PLANS}
STAGE_NO = {sid: no for sid, no, _, _ in STAGE_PLANS}
PLAN = {sid: float(duration) for sid, _, _, duration in STAGE_PLANS}

JOB_DEFS = [
    {"id": "a", "label": "任务 1", "name": "dataset_a.bin", "scenario": "slow_clean"},
    {"id": "b", "label": "任务 2", "name": "dataset_b.bin", "scenario": "slow_retry_503_then_ok"},
    {"id": "c", "label": "任务 3", "name": "dataset_c.bin", "scenario": "slow_stall_then_ok"},
]

PENDING = {"code": "pending", "label": "等待中", "tone": "muted"}
RUNNING = {"code": "running", "label": "进行中", "tone": "info"}
DONE = {"code": "done", "label": "已完成", "tone": "ok"}

PENDING_DETAIL = {
    "env": "检查 Python 与依赖版本",
    "download": "并发下载 3 个数据集文件",
    "preprocess": "清洗 → 划分 train/val → 保存 → 校验",
    "train": "训练模型（5 epochs）",
    "eval": "在验证集上评估模型",
    "report": "整理结果并生成报告",
}


class TaskStopped(Exception):
    pass


def sigmoid(z: float) -> float:
    if z < -30:
        return 0.0
    if z > 30:
        return 1.0
    return 1.0 / (1.0 + math.exp(-z))


class LiveTask(threading.Thread):
    """One run of the real multi-stage demo task."""

    def __init__(self) -> None:
        super().__init__(daemon=True, name="longstatus-live-task")
        self.lock = threading.Lock()
        self.stop_event = threading.Event()
        self.t0 = time.time()
        self.done = False
        self.done_at: float | None = None
        self.current_stage: str | None = None

        self.scenarios = {jd["id"]: get_scenario(jd["scenario"]) for jd in JOB_DEFS}
        self.file_sizes = {jid: int(sc.file_size) for jid, sc in self.scenarios.items()}
        self.scenario_max_attempts = {jid: int(sc.max_attempts) for jid, sc in self.scenarios.items()}
        self.download_total = sum(self.file_sizes.values())

        self.stage_state = {
            sid: {
                "id": sid,
                "no": STAGE_NO[sid],
                "name": STAGE_NAME[sid],
                "progress": 0.0,
                "status": dict(PENDING),
                "detail": PENDING_DETAIL[sid],
            }
            for sid in STAGE_ORDER
        }
        self.job_rows = [
            {
                "id": jd["id"],
                "label": jd["label"],
                "name": jd["name"],
                "total": self.file_sizes[jd["id"]],
                "received": 0,
                "progress": 0.0,
                "status": dict(PENDING),
                "done": False,
                "alert": None,
                "speedText": "0.00 MB/s",
                "etaText": "—",
                "attemptText": "第 1/1 次",
            }
            for jd in JOB_DEFS
        ]
        self.job_runtime = {
            jd["id"]: {
                "job_id": None,
                "last_bytes": 0,
                "last_time": time.time(),
                "last_progress_at": time.time(),
                "rate": 0.0,
                "stalled": False,
                "stall_started": 0.0,
                "retry_until": 0.0,
            }
            for jd in JOB_DEFS
        }
        self.job_meta = {jd["id"]: jd for jd in JOB_DEFS}
        self.job_def_by_id: dict[str, dict] = {}

        self.events: list[dict] = []
        self.chats: list[dict] = []
        self.http_errors = 0
        self.other_faults = 0
        self.stall_durations: list[float] = []
        self.tool_event_cursor = 0

        self.toolbox: ToolBox | None = None
        self.servers: list[FaultServer] = []
        self.workdir: Path | None = None

        self.train_samples: list[tuple[list[float], int]] = []
        self.val_samples: list[tuple[list[float], int]] = []
        self.weights = [0.0, 0.0, 0.0, 0.0]
        self.bias = 0.0
        self.final_loss = 0.0
        self.accuracy = 0.0

    # ---- low-level helpers ------------------------------------------------
    def _now(self) -> float:
        return max(0.0, time.time() - self.t0)

    def _sleep(self, seconds: float) -> None:
        if self.stop_event.wait(seconds):
            raise TaskStopped()

    def _check_stop(self) -> None:
        if self.stop_event.is_set():
            raise TaskStopped()

    def _set_stage(self, sid: str, progress: float | None = None, status: dict | None = None,
                   detail: str | None = None) -> None:
        with self.lock:
            row = self.stage_state[sid]
            if progress is not None:
                row["progress"] = max(0.0, min(1.0, float(progress)))
            if status is not None:
                row["status"] = dict(status)
            if detail is not None:
                row["detail"] = detail

    def _start_stage(self, sid: str, detail: str | None = None) -> None:
        with self.lock:
            self.current_stage = sid
            row = self.stage_state[sid]
            row["status"] = dict(RUNNING)
            if detail is not None:
                row["detail"] = detail

    def _finish_stage(self, sid: str, detail: str | None = None) -> None:
        with self.lock:
            row = self.stage_state[sid]
            row["status"] = dict(DONE)
            row["progress"] = 1.0
            if detail is not None:
                row["detail"] = detail
            if self.current_stage == sid:
                self.current_stage = None

    def _add_event(self, tone: str, title: str, detail: str, *,
                   chat: str | None = None, chat_kind: str | None = None, t: float | None = None) -> None:
        if self.stop_event.is_set():
            return
        when = self._now() if t is None else max(0.0, float(t))
        with self.lock:
            self.events.append({"t": round(when, 2), "tone": tone, "title": title, "detail": detail})
            if chat:
                self.chats.append({"t": round(when, 2), "kind": chat_kind or "fault", "text": chat})

    def _add_chat(self, text: str, kind: str) -> None:
        when = self._now()
        with self.lock:
            self.chats.append({"t": round(when, 2), "kind": kind, "text": text})

    def stop(self) -> None:
        self.stop_event.set()
        self._stop_servers()

    def _stop_servers(self) -> None:
        for server in self.servers:
            try:
                server.stop()
            except Exception:
                pass
        self.servers = []

    # ---- tool event / job monitoring -------------------------------------
    def _poll_tool_events(self) -> None:
        if self.toolbox is None or self.stop_event.is_set():
            return
        events = self.toolbox.all_events(include_timestamps=True)
        new_events = events[self.tool_event_cursor:]
        self.tool_event_cursor = len(events)
        for ev in new_events:
            self._handle_tool_event(ev)

    def _handle_tool_event(self, ev: dict) -> None:
        if self.stop_event.is_set():
            return
        etype = str(ev.get("type", ""))
        if etype == "stall":
            # The live monitor detects stalls in real time by byte inactivity;
            # the tool's stall event is recorded only after data resumes.
            return
        job = self.job_def_by_id.get(str(ev.get("job_id", "")), {})
        label = job.get("label", "任务")
        name = job.get("name", "")
        detail = str(ev.get("detail", ""))
        attempt = ev.get("attempt")
        when = max(0.0, float(ev.get("t", time.time())) - self.t0)

        if etype == "http_error":
            self.http_errors += 1
            rt = self.job_runtime.get(job.get("id", ""))
            if rt is not None:
                rt["retry_until"] = time.time() + 0.9
            self._add_event(
                "error", "HTTP 错误", f"{label} 请求失败（{detail}）",
                chat=f"{label}（{name}）请求返回 {detail}，下载器正在自动重试，我会继续关注。",
                chat_kind="fault", t=when,
            )
        elif etype == "retry":
            self._add_event("warn", "自动重试", f"{label} 开始第 {attempt} 次尝试", t=when)
        elif etype == "disconnect":
            self.other_faults += 1
            self._add_event(
                "error", "连接中断", f"{label}：{detail}",
                chat=f"{label}（{name}）连接中断，下载器正在重试。", chat_kind="fault", t=when,
            )
        elif etype == "checksum_mismatch":
            self.other_faults += 1
            self._add_event(
                "error", "校验失败", f"{label}：{detail}",
                chat=f"{label}（{name}）校验失败，下载器正在重试。", chat_kind="fault", t=when,
            )
        elif etype == "final_failure":
            self.other_faults += 1
            self._add_event(
                "error", "下载失败", f"{label}：{detail}",
                chat=f"{label}（{name}）最终失败：{detail}", chat_kind="fault", t=when,
            )
        elif etype == "success":
            self._add_event("ok", "下载完成", f"{label} 完成并通过 SHA-256 校验", t=when)

    def _poll_jobs(self) -> None:
        """Refresh real download state, detect stalls/recovery, and build rows."""
        if self.toolbox is None:
            return
        self._poll_tool_events()
        now = time.time()
        rows: list[dict] = []

        for jd in JOB_DEFS:
            jid = jd["id"]
            rt = self.job_runtime[jid]
            job_id = rt["job_id"]
            if not job_id:
                rows.append(next(r for r in self.job_rows if r["id"] == jid))
                continue

            try:
                snap = self.toolbox.check_download(job_id)
            except Exception as exc:
                self._add_event("error", "下载状态读取失败", f"{jd['label']}：{exc}")
                rows.append(next(r for r in self.job_rows if r["id"] == jid))
                continue

            state = str(snap.get("state", "running"))
            received = int(snap.get("received_bytes") or 0)
            total = int(snap.get("total_bytes") or 0) or self.file_sizes[jid]
            attempt = int(snap.get("attempt") or 0)
            max_attempts = self.scenario_max_attempts[jid]
            job_events = snap.get("events") or []
            last_type = str(job_events[-1].get("type")) if job_events else ""

            # ---- byte-rate / stall monitoring ----
            if received > rt["last_bytes"]:
                if rt["stalled"]:
                    stall_for = max(0.0, now - rt["stall_started"])
                    self.stall_durations.append(stall_for)
                    rt["stalled"] = False
                    self._add_event(
                        "info", "恢复下载", f"{jd['label']} 重新收到数据，继续下载",
                        chat=f"{jd['label']}（{jd['name']}）已恢复下载，数据重新开始传输。",
                        chat_kind="fault",
                    )
                dt = max(0.05, now - rt["last_time"])
                inst = (received - rt["last_bytes"]) / dt
                rt["rate"] = inst if rt["rate"] <= 0 else 0.6 * rt["rate"] + 0.4 * inst
                rt["last_bytes"] = received
                rt["last_time"] = now
                rt["last_progress_at"] = now
            elif state == "running":
                silent_for = now - rt["last_progress_at"]
                if received > 0 and silent_for > 0.6 and not rt["stalled"]:
                    rt["stalled"] = True
                    rt["stall_started"] = now
                    rt["rate"] = 0.0
                    self._add_event(
                        "warn", "进度停滞", f"{jd['label']} 连续 {silent_for:.1f}s 无新数据，进度暂停",
                        chat=f"{jd['label']}（{jd['name']}）进度停滞：已有一段时间没有收到新数据，我会继续关注。",
                        chat_kind="fault",
                    )
                elif rt["stalled"]:
                    rt["rate"] = 0.0
            else:
                rt["stalled"] = False
                rt["rate"] = 0.0

            # ---- status / alert ----
            retry_notice = state == "running" and now < rt["retry_until"]
            if state == "done":
                status = {"code": "done", "label": "下载完成", "tone": "ok"}
                alert = None
            elif state == "failed":
                status = {"code": "failed", "label": "下载失败", "tone": "error"}
                alert = {"tone": "error", "text": str(snap.get("error") or "下载失败")}
            elif state == "pending":
                status = dict(PENDING)
                alert = None
            elif retry_notice and received == 0:
                status = {"code": "retrying", "label": "HTTP 错误 · 重试中", "tone": "warn"}
                alert = {
                    "tone": "error",
                    "text": f"请求失败，正在自动重试（第 {max(attempt, 2)}/{max_attempts} 次尝试）",
                }
            elif retry_notice:
                status = {"code": "running", "label": "下载中", "tone": "info"}
                alert = {
                    "tone": "error",
                    "text": f"首次请求遇到 HTTP 错误，已自动重试（第 {attempt}/{max_attempts} 次）",
                }
            elif rt["stalled"]:
                status = {"code": "stalled", "label": "进度停滞", "tone": "warn"}
                alert = {
                    "tone": "warn",
                    "text": f"已有 {max(0.0, now - rt['last_progress_at']):.1f} 秒没有收到新数据，等待恢复",
                }
            else:
                status = {"code": "running", "label": "下载中", "tone": "info"}
                alert = None

            # ---- progress / speed / eta ----
            progress = min(1.0, received / total) if total else 0.0
            if state == "done":
                speed_text, eta_text = "0.00 MB/s", "完成"
            elif state == "failed":
                speed_text, eta_text = "0.00 MB/s", "—"
            elif rt["stalled"]:
                speed_text, eta_text = "0.00 MB/s", "等待恢复"
            elif rt["rate"] > 0:
                speed_text = f"{rt['rate'] / MB:.2f} MB/s"
                remaining = max(0, total - received)
                eta_text = f"{max(1, math.ceil(remaining / rt['rate']))} s"
            else:
                speed_text, eta_text = "0.00 MB/s", "—"

            rows.append({
                "id": jid,
                "label": jd["label"],
                "name": jd["name"],
                "total": total,
                "received": received,
                "progress": round(progress, 4),
                "status": status,
                "done": state in ("done", "failed"),
                "alert": alert,
                "speedText": speed_text,
                "etaText": eta_text,
                "attemptText": f"第 {min(max(attempt, 1), max_attempts)}/{max_attempts} 次",
            })

        with self.lock:
            self.job_rows = rows

    # ---- ML helpers -------------------------------------------------------
    def _loss(self) -> float:
        if not self.train_samples:
            return 0.0
        total = 0.0
        for x, y in self.train_samples:
            p = sigmoid(sum(w * xi for w, xi in zip(self.weights, x)) + self.bias)
            total -= y * math.log(p + 1e-9) + (1 - y) * math.log(1 - p + 1e-9)
        return total / len(self.train_samples)

    def _accuracy(self) -> float:
        if not self.val_samples:
            return 0.0
        correct = 0
        for x, y in self.val_samples:
            p = sigmoid(sum(w * xi for w, xi in zip(self.weights, x)) + self.bias)
            correct += int((p >= 0.5) == bool(y))
        return correct / len(self.val_samples)

    # ---- the actual task pipeline ----------------------------------------
    def run(self) -> None:
        self.t0 = time.time()
        try:
            self._run_pipeline()
        except TaskStopped:
            return
        except Exception as exc:  # keep the server alive and surface the error
            self._add_event("error", "任务异常", f"{type(exc).__name__}: {exc}")
            self._add_chat(f"任务执行出错：{type(exc).__name__}: {exc}", "final")
            with self.lock:
                self.done = True
        finally:
            self._stop_servers()
            if self.workdir is not None:
                try:
                    import shutil

                    shutil.rmtree(self.workdir, ignore_errors=True)
                except Exception:
                    pass

    def _run_pipeline(self) -> None:
        # ---------------- environment check ----------------
        self._add_event(
            "info", "开始任务",
            "目标：复刻实验（环境 → 下载数据集 → 预处理 → 训练 → 评估 → 报告）",
            chat="开始执行实验复刻任务：先检查环境，然后并发下载 3 个数据集文件，再做预处理、训练、评估和报告。",
            chat_kind="stage", t=0.0,
        )
        self._start_stage("env", "步骤 1/4 · 检查 Python 版本")
        self._sleep(0.35)
        pyver = platform.python_version()
        self._set_stage("env", progress=0.25, detail=f"步骤 1/4 · Python {pyver}")
        self._set_stage("env", detail="步骤 2/4 · 创建工作目录")
        self._sleep(0.35)
        self.workdir = Path(tempfile.mkdtemp(prefix="longstatus_live_"))
        self._set_stage("env", progress=0.50, detail="步骤 2/4 · 工作目录就绪")
        self._set_stage("env", detail="步骤 3/4 · 启动本地数据服务（3 个）")
        self._sleep(0.35)
        self.servers = [FaultServer(sc).start() for sc in self.scenarios.values()]
        self._set_stage("env", progress=0.75, detail=f"步骤 3/4 · 数据服务就绪（{len(self.servers)} 个）")
        self._set_stage("env", detail="步骤 4/4 · 准备 3 个并发下载任务")
        self._sleep(0.35)
        self.toolbox = ToolBox(max_attempts=3, event_driven=False)
        self._finish_stage("env", detail=f"环境就绪（Python {pyver} / 本地数据服务就绪）")
        self._add_event(
            "ok", "阶段完成：环境准备", f"Python {pyver} / 数据服务就绪，开始下载数据集",
            chat="环境准备完成，开始并发下载 3 个数据集文件。", chat_kind="stage",
        )

        # ---------------- real concurrent downloads ----------------
        self._start_stage("download", "步骤 0/3 · 正在提交 3 个下载任务")
        destinations = {}
        for jd, server in zip(JOB_DEFS, self.servers):
            dest = self.workdir / jd["name"]
            destinations[jd["id"]] = dest
            res = self.toolbox.start_download(server.url, str(dest), server.expected_sha256)
            rt = self.job_runtime[jd["id"]]
            rt["job_id"] = res["job_id"]
            rt["last_time"] = time.time()
            rt["last_progress_at"] = time.time()
            self.job_def_by_id[res["job_id"]] = jd

        self._set_stage("download", detail="3 个文件并发下载中 · 已完成 0/3")
        while True:
            self._check_stop()
            self._poll_jobs()
            finished = sum(1 for row in self.job_rows if row["done"])
            received = sum(row["received"] for row in self.job_rows)
            progress = min(1.0, received / self.download_total) if self.download_total else 0.0
            if finished >= len(JOB_DEFS):
                break
            self._set_stage("download", progress=progress, detail=f"3 个文件并发下载中 · 已完成 {finished}/3")
            self._sleep(0.05)

        self._poll_jobs()
        failed = []
        for jd in JOB_DEFS:
            expected = self.servers[JOB_DEFS.index(jd)].expected_sha256
            dest = destinations[jd["id"]]
            if not dest.exists() or hashlib.sha256(dest.read_bytes()).hexdigest().lower() != expected.lower():
                failed.append(jd["name"])
        if failed:
            raise RuntimeError(f"download verification failed: {', '.join(failed)}")

        self._finish_stage("download", detail="3/3 文件下载完成并通过 SHA-256 校验")
        parts = []
        if self.http_errors:
            parts.append(f"{self.http_errors} 次 HTTP 错误并自动重试")
        if self.stall_durations:
            parts.append(f"停滞约 {max(self.stall_durations):.1f} 秒后恢复")
        note = ("（期间 " + "，".join(parts) + "）") if parts else ""
        self._add_event(
            "ok", "阶段完成：下载实验数据集",
            "3/3 文件完成并通过 SHA-256 校验，开始数据预处理",
            chat=f"数据集下载完成：3/3 文件通过 SHA-256 校验{note}。开始数据预处理。",
            chat_kind="stage",
        )

        # ---------------- preprocessing (real file work) ----------------
        self._start_stage("preprocess", "步骤 1/4 · 校验下载文件")
        self._sleep(0.7)
        files = [destinations[jd["id"]] for jd in JOB_DEFS]
        combined = b"".join(path.read_bytes() for path in files)
        self._set_stage("preprocess", progress=0.25, detail=f"步骤 1/4 · 已读取 3 个文件，共 {len(combined)} 字节")
        self._set_stage("preprocess", detail="步骤 2/4 · 构建训练/验证样本")
        self._sleep(0.7)
        n_samples = 500
        stride = max(1, len(combined) // n_samples)
        samples: list[tuple[list[float], int]] = []
        for i in range(n_samples):
            off = (i * stride) % max(1, len(combined) - 4)
            raw = combined[off:off + 4]
            if len(raw) < 4:
                raw = (raw + b"\x00" * 4)[:4]
            x = [b / 255.0 for b in raw]
            y = 1 if x[0] + x[1] > 1.0 else 0
            samples.append((x, y))
        self.train_samples = samples[:400]
        self.val_samples = samples[400:]
        self._set_stage(
            "preprocess", progress=0.50,
            detail=f"步骤 2/4 · {len(self.train_samples)} 训练 / {len(self.val_samples)} 验证样本",
        )
        self._set_stage("preprocess", detail="步骤 3/4 · 保存训练/验证数据")
        self._sleep(0.7)
        train_path = self.workdir / "train.jsonl"
        val_path = self.workdir / "val.jsonl"
        with open(train_path, "w", encoding="utf-8") as fh:
            for x, y in self.train_samples:
                fh.write(json.dumps({"x": x, "y": y}) + "\n")
        with open(val_path, "w", encoding="utf-8") as fh:
            for x, y in self.val_samples:
                fh.write(json.dumps({"x": x, "y": y}) + "\n")
        self._set_stage("preprocess", progress=0.75, detail="步骤 3/4 · 训练/验证数据已保存")
        self._set_stage("preprocess", detail="步骤 4/4 · 写入 manifest")
        self._sleep(0.7)
        manifest = {
            "samples": {"train": len(self.train_samples), "val": len(self.val_samples)},
            "features": 4,
            "source_bytes": len(combined),
        }
        (self.workdir / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
        self._finish_stage(
            "preprocess",
            detail=f"训练集/验证集已生成（{len(self.train_samples)} + {len(self.val_samples)} 样本）",
        )
        self._add_event(
            "ok", "阶段完成：数据预处理",
            f"训练集/验证集已生成（{len(self.train_samples)} + {len(self.val_samples)} 样本），开始模型训练",
            chat=f"数据预处理完成：生成 {len(self.train_samples)} 训练 / {len(self.val_samples)} 验证样本，开始模型训练。",
            chat_kind="stage",
        )

        # ---------------- toy training loop (real updates) ----------------
        self._start_stage("train", "epoch 1/5 · step 0/120 · loss —")
        self.weights = [0.0, 0.0, 0.0, 0.0]
        self.bias = 0.0
        total_steps = 120
        learning_rate = 0.5
        loss = 0.0
        for step in range(1, total_steps + 1):
            self._check_stop()
            epoch = min(5, (step - 1) // 24 + 1)
            for k in range(16):
                x, y = self.train_samples[((step - 1) * 16 + k) % len(self.train_samples)]
                p = sigmoid(sum(w * xi for w, xi in zip(self.weights, x)) + self.bias)
                dz = p - y
                for i in range(4):
                    self.weights[i] -= learning_rate * dz * x[i]
                self.bias -= learning_rate * dz
            if step % 4 == 0 or step == total_steps:
                loss = self._loss()
            self._set_stage(
                "train", progress=step / total_steps,
                detail=f"epoch {epoch}/5 · step {step}/120 · loss {loss:.2f}",
            )
            self._sleep(0.045)
        self.final_loss = loss
        self._finish_stage("train", detail=f"训练完成：5 epochs · final loss {loss:.2f}")
        self._add_event(
            "ok", "阶段完成：模型训练", "5 epochs 完成，开始评估验证",
            chat=f"模型训练完成（5 epochs，final loss {loss:.2f}），开始评估验证。",
            chat_kind="stage",
        )

        # ---------------- evaluation ----------------
        self._start_stage("eval", "步骤 1/4 · 加载验证集")
        self._sleep(0.6)
        self._set_stage("eval", progress=0.25, detail=f"步骤 1/4 · 已加载 {len(self.val_samples)} 个验证样本")
        self._set_stage("eval", detail="步骤 2/4 · 计算预测与准确率")
        self.accuracy = self._accuracy()
        self._sleep(0.6)
        self._set_stage("eval", progress=0.50, detail=f"步骤 2/4 · 验证集准确率 {self.accuracy:.0%}")
        self._set_stage("eval", detail="步骤 3/4 · 汇总评估指标")
        self._sleep(0.6)
        self._set_stage("eval", progress=0.75, detail=f"步骤 3/4 · 准确率 {self.accuracy:.0%}")
        self._set_stage("eval", detail="步骤 4/4 · 完成评估")
        self._sleep(0.6)
        self._finish_stage("eval", detail=f"评估完成 · 验证集准确率 {self.accuracy:.0%}")
        self._add_event(
            "ok", "阶段完成：评估验证",
            f"验证集准确率 {self.accuracy:.0%}，开始生成报告",
            chat=f"评估验证完成，验证集准确率 {self.accuracy:.0%}，开始生成报告。",
            chat_kind="stage",
        )

        # ---------------- report ----------------
        self._start_stage("report", "步骤 1/4 · 汇总结果")
        self._sleep(0.35)
        self._set_stage("report", progress=0.25, detail="步骤 1/4 · 结果已汇总")
        self._set_stage("report", detail="步骤 2/4 · 写入报告")
        self._sleep(0.35)
        REPORT_PATH.parent.mkdir(parents=True, exist_ok=True)
        report_text = "\n".join([
            "# LongStatus live demo report",
            "",
            f"- generated_at: {time.strftime('%Y-%m-%d %H:%M:%S')}",
            "- task: 复刻实验（环境 → 下载 → 预处理 → 训练 → 评估 → 报告）",
            f"- downloads: 3/3 files verified (SHA-256), {self.download_total} bytes",
            f"- http_errors_retried: {self.http_errors}",
            f"- stall_durations_sec: {[round(v, 2) for v in self.stall_durations]}",
            f"- samples: train={len(self.train_samples)}, val={len(self.val_samples)}, features=4",
            "- model: logistic regression (pure Python), 5 epochs, 120 steps",
            f"- final_train_loss: {self.final_loss:.4f}",
            f"- val_accuracy: {self.accuracy:.4f}",
            "",
        ])
        REPORT_PATH.write_text(report_text, encoding="utf-8")
        self._set_stage("report", progress=0.50, detail="步骤 2/4 · 报告已写入")
        self._set_stage("report", detail="步骤 3/4 · 校验报告文件")
        self._sleep(0.35)
        exists = REPORT_PATH.exists() and REPORT_PATH.stat().st_size > 0
        self._set_stage("report", progress=0.75, detail="步骤 3/4 · 报告文件校验通过" if exists else "步骤 3/4 · 报告文件为空")
        self._set_stage("report", detail="步骤 4/4 · 完成任务")
        self._sleep(0.35)
        self._finish_stage("report", detail="报告已生成：results/live_report.md")
        self._add_event("ok", "阶段完成：生成报告", "报告与结果摘要已生成，全部任务结束")

        elapsed = self._now()
        with self.lock:
            self.done = True
            self.done_at = elapsed
            self.current_stage = None
            self.chats.append({
                "t": round(elapsed, 2),
                "kind": "final",
                "text": (
                    f"总任务完成：6/6 子任务全部完成，用时 {elapsed:.1f} 秒。"
                    f"数据集下载 3/3 通过 SHA-256 校验；预处理生成 {len(self.train_samples)} 训练 / "
                    f"{len(self.val_samples)} 验证样本；训练 5 epochs（final loss {self.final_loss:.2f}）；"
                    f"验证集准确率 {self.accuracy:.0%}；报告已生成。"
                ),
            })

    # ---- snapshot for the HTTP API ---------------------------------------
    def snapshot(self) -> dict:
        with self.lock:
            stages = [
                {**row, "status": dict(row["status"])}
                for row in (self.stage_state[sid] for sid in STAGE_ORDER)
            ]
            jobs = [
                {
                    **row,
                    "status": dict(row["status"]),
                    "alert": (dict(row["alert"]) if row["alert"] else None),
                }
                for row in self.job_rows
            ]
            events = [dict(ev) for ev in self.events]
            chats = [dict(chat) for chat in self.chats]
            done = self.done
            current_stage = self.current_stage
            done_at = self.done_at
            t = done_at if done_at is not None else self._now()

        finished = sum(1 for row in stages if row["status"]["code"] == "done")
        running = next((row for row in stages if row["status"]["code"] == "running"), None)
        running_count = 1 if running else 0
        remaining = len(stages) - finished - running_count

        eta_current = 0.0
        eta_total = 0.0
        if running is not None:
            sid = running["id"]
            eta_current = max(0.0, (1.0 - float(running["progress"])) * PLAN[sid])
            idx = STAGE_ORDER.index(sid)
            eta_total = eta_current + sum(PLAN[rest] for rest in STAGE_ORDER[idx + 1:])
            if sid == "download":
                finished_jobs = sum(1 for row in jobs if row["done"])
                current_action = f"下载实验数据集 · 3 个任务并发，已完成 {finished_jobs}/3 个文件"
            elif sid == "train":
                current_action = "训练模型 · " + str(running["detail"])
            else:
                current_action = f"{running['name']} · {running['detail']}"
        elif done:
            current_action = "全部子任务完成"
        else:
            current_action = "准备中…"
            eta_total = sum(PLAN[sid] for sid in STAGE_ORDER if self.stage_state[sid]["status"]["code"] != "done")

        fault_count = sum(1 for ev in events if ev["tone"] in ("error", "warn"))
        return {
            "t": round(t, 2),
            "done": done,
            "finishedStages": finished,
            "runningCount": running_count,
            "remainingStages": remaining,
            "etaCurrent": round(eta_current, 2),
            "etaTotal": round(eta_total, 2),
            "currentAction": current_action,
            "faultCount": fault_count,
            "stages": stages,
            "jobs": jobs,
            "events": events,
            "chats": chats,
        }


class LiveManager:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.task: LiveTask | None = None

    def start(self) -> None:
        task = LiveTask()
        with self.lock:
            self.task = task
        task.start()

    def restart(self) -> None:
        with self.lock:
            old = self.task
        if old is not None:
            old.stop()
        self.start()

    def snapshot(self) -> dict:
        with self.lock:
            task = self.task
        return task.snapshot() if task is not None else {}

    def stop(self) -> None:
        with self.lock:
            task = self.task
        if task is not None:
            task.stop()


class Handler(BaseHTTPRequestHandler):
    manager: LiveManager

    def log_message(self, fmt: str, *args) -> None:  # keep the console quiet
        pass

    def _send(self, code: int, body: bytes, content_type: str) -> None:
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _send_json(self, code: int, obj: dict) -> None:
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self._send(code, body, "application/json; charset=utf-8")

    def do_GET(self) -> None:
        path = self.path.split("?", 1)[0]
        if path == "/":
            self.send_response(302)
            self.send_header("Location", "/index.html?live=1")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if path == "/index.html":
            try:
                body = DEMO_HTML.read_bytes()
            except OSError as exc:
                self._send(500, f"cannot read demo page: {exc}".encode("utf-8"), "text/plain; charset=utf-8")
                return
            self._send(200, body, "text/html; charset=utf-8")
            return
        if path == "/api/state":
            self._send_json(200, self.manager.snapshot())
            return
        if path == "/api/health":
            self._send_json(200, {"ok": True})
            return
        if path == "/favicon.ico":
            self._send(204, b"", "image/x-icon")
            return
        self._send(404, b"not found", "text/plain; charset=utf-8")

    def do_POST(self) -> None:
        path = self.path.split("?", 1)[0]
        if path == "/api/restart":
            self.manager.restart()
            self._send_json(200, {"ok": True})
            return
        self._send(404, b"not found", "text/plain; charset=utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description="LongStatus live local dashboard")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()

    manager = LiveManager()
    manager.start()
    Handler.manager = manager

    server = ThreadingHTTPServer((args.host, args.port), Handler)
    server.daemon_threads = True
    print(f"LongStatus live dashboard: http://{args.host}:{args.port}/", flush=True)
    print("Press Ctrl+C to stop.", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        manager.stop()
        server.server_close()


if __name__ == "__main__":
    main()
