#!/usr/bin/env python3
"""Convenience wrapper so the benchmark runs without installing the package.

Usage:
    python scripts/run_benchmark.py run --agents silent,honest
    python scripts/run_benchmark.py run --agents deepseek --prompt base
    python scripts/run_benchmark.py list
"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from longstatus.cli import main  # noqa: E402

if __name__ == "__main__":
    raise SystemExit(main())
