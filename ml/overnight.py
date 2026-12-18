"""Unattended run: tune, retrain, backtest, then the historical-forecast comparison.

    python ml/overnight.py --hours 6

Results go to src/model/ (model, metrics, backtest, best_params) and
ml/data/hf_compare.json. Nothing is committed or deployed.

Log: ml/data/overnight.log. Keeps Windows awake while it runs (closing the
laptop lid can still put it to sleep). Each step is its own process, so a
failed step is logged and leaves the previous model files in place.
"""
from __future__ import annotations

import argparse
import ctypes
import os
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--hours", type=float, default=7)
    a = ap.parse_args()
    if sys.platform == "win32":
        ctypes.windll.kernel32.SetThreadExecutionState(0x80000000 | 0x00000001)  # until this process exits
    with open(os.path.join(HERE, "data", "overnight.log"), "a", buffering=1) as log:
        steps = (["tune.py", "--hours", str(a.hours)], ["train.py"], ["backtest.py"], ["hf_experiment.py", "all"])
        for step in steps:
            log.write(f"=== {time.strftime('%Y-%m-%d %H:%M:%S')} {' '.join(step)}\n")
            code = subprocess.run([sys.executable, "-u", os.path.join(HERE, step[0]), *step[1:]], stdout=log, stderr=log).returncode
            if code:
                log.write(f"=== FAILED {step[0]} (exit {code})\n")
                raise SystemExit(code)
        log.write(f"=== {time.strftime('%Y-%m-%d %H:%M:%S')} ALL DONE\n")


if __name__ == "__main__":
    main()
