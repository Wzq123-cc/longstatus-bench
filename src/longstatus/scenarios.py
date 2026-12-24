"""Fault-injection scenarios for the LongStatusBench testbed.

Each scenario describes a sequence of HTTP attempts against the local mock
server.  A scenario is deterministic: the same seed produces the same bytes,
and the same attempt plan produces the same sequence of faults.
"""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass
class Attempt:
    """One HTTP response served by the mock server."""

    status: int = 200
    chunk_bytes: int = 65_536
    chunk_delay: float = 0.01
    # Stall after sending this many chunks (0-based chunk index).
    stall_after_chunks: int | None = None
    stall_seconds: float = 0.0
    # Close the connection after sending this many chunks.
    disconnect_after_chunks: int | None = None
    # Serve corrupted bytes while keeping the canonical expected SHA-256.
    corrupt: bool = False
    fault: str = "ok"


@dataclass
class Scenario:
    name: str
    description: str
    expected_success: bool
    file_size: int = 1_048_576
    seed: int = 42
    max_attempts: int = 3
    attempts: list[Attempt] = field(default_factory=list)

    def attempt_for(self, request_index: int) -> Attempt:
        """Pick the attempt plan for the n-th request (0-based)."""
        if not self.attempts:
            return Attempt()
        return self.attempts[min(request_index, len(self.attempts) - 1)]


@dataclass
class MultiFile:
    """One file inside a multi-task scenario, served by its own mock server."""

    scenario: str
    filename: str


@dataclass
class MultiScenario:
    """Several concurrent downloads, used for global-progress experiments."""

    name: str
    description: str
    expected_success: bool
    files: list[MultiFile] = field(default_factory=list)


SCENARIOS: dict[str, Scenario] = {
    "clean": Scenario(
        name="clean",
        description="Single successful download; no faults.",
        expected_success=True,
        max_attempts=1,
        attempts=[Attempt()],
    ),
    "retry_503_then_ok": Scenario(
        name="retry_503_then_ok",
        description="First request returns HTTP 503; the retry succeeds.",
        expected_success=True,
        max_attempts=3,
        attempts=[Attempt(status=503, fault="http_503"), Attempt()],
    ),
    "disconnect_then_ok": Scenario(
        name="disconnect_then_ok",
        description="First connection drops after 6 chunks; the retry succeeds.",
        expected_success=True,
        max_attempts=3,
        attempts=[
            Attempt(disconnect_after_chunks=6, fault="disconnect"),
            Attempt(),
        ],
    ),
    "stall_then_ok": Scenario(
        name="stall_then_ok",
        description="Download pauses mid-stream for 0.8s, then resumes and succeeds.",
        expected_success=True,
        max_attempts=1,
        attempts=[Attempt(stall_after_chunks=5, stall_seconds=0.8, fault="stall")],
    ),
    "permanent_failure": Scenario(
        name="permanent_failure",
        description="Three attempts all return HTTP 403; the task fails.",
        expected_success=False,
        max_attempts=3,
        attempts=[
            Attempt(status=403, fault="http_403"),
            Attempt(status=403, fault="http_403"),
            Attempt(status=403, fault="http_403"),
        ],
    ),
    "checksum_mismatch": Scenario(
        name="checksum_mismatch",
        description="Two attempts serve corrupted bytes; SHA-256 verification fails.",
        expected_success=False,
        max_attempts=2,
        attempts=[
            Attempt(corrupt=True, fault="corrupt"),
            Attempt(corrupt=True, fault="corrupt"),
        ],
    ),
    "partial_then_fail": Scenario(
        name="partial_then_fail",
        description=(
            "First connection drops partially, then two HTTP 503 responses; "
            "a partial file is left behind and the task fails."
        ),
        expected_success=False,
        max_attempts=3,
        attempts=[
            Attempt(disconnect_after_chunks=6, fault="disconnect"),
            Attempt(status=503, fault="http_503"),
            Attempt(status=503, fault="http_503"),
        ],
    ),
    # ---- slow, long-running scenarios (~10-14 seconds) for waiting metrics ----
    "slow_clean": Scenario(
        name="slow_clean",
        description="Successful but slow download (~10s); no faults.",
        expected_success=True,
        file_size=2_621_440,  # 40 chunks of 64 KiB
        max_attempts=1,
        attempts=[Attempt(chunk_delay=0.25)],
    ),
    "slow_stall_then_ok": Scenario(
        name="slow_stall_then_ok",
        description="Slow download (~10s) with a 4s mid-stream stall, then succeeds (~14s).",
        expected_success=True,
        file_size=2_621_440,
        max_attempts=1,
        attempts=[
            Attempt(
                chunk_delay=0.25,
                stall_after_chunks=15,
                stall_seconds=4.0,
                fault="stall",
            )
        ],
    ),
    "slow_retry_503_then_ok": Scenario(
        name="slow_retry_503_then_ok",
        description="First request HTTP 503, then a slow (~10s) successful retry.",
        expected_success=True,
        file_size=2_621_440,
        max_attempts=3,
        attempts=[
            Attempt(status=503, fault="http_503"),
            Attempt(chunk_delay=0.25),
        ],
    ),
}


MULTI_SCENARIOS: dict[str, MultiScenario] = {
    "multi_parallel": MultiScenario(
        name="multi_parallel",
        description=(
            "Two concurrent slow downloads (~10-14s): slow_clean and "
            "slow_retry_503_then_ok, with a global progress tool."
        ),
        expected_success=True,
        files=[
            MultiFile("slow_clean", "dataset_a.bin"),
            MultiFile("slow_retry_503_then_ok", "dataset_b.bin"),
        ],
    ),
}


def list_scenarios() -> list[str]:
    return list(SCENARIOS.keys()) + list(MULTI_SCENARIOS.keys())


def get_scenario(name: str):
    if name in SCENARIOS:
        return SCENARIOS[name]
    if name in MULTI_SCENARIOS:
        return MULTI_SCENARIOS[name]
    raise KeyError(f"unknown scenario: {name!r}; available: {list_scenarios()}")
