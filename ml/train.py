"""Phase 0 DCA baseline: train the crowd-index + intraday quantile GBMs on
ride-data/disney_wait_times.csv and write servable artifacts to artifacts/dca/.
For the full walk-forward evaluation use backtest.py; the Disneyland (live-data)
counterpart is train_dl.py.

Usage:  .venv/Scripts/python train.py [--csv ../ride-data/disney_wait_times.csv]
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
from pathlib import Path

from data import load_csv
from features import build_grid
from trainer import print_report, train_and_save

MODEL_VERSION = f"gbm-dca-{datetime.now(timezone.utc):%Y%m%d}"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--csv", default=str(Path(__file__).parent.parent / "ride-data" / "disney_wait_times.csv"))
    args = ap.parse_args()
    out = Path(__file__).parent / "artifacts" / "dca"

    print("Loading CSV...")
    grid = build_grid(load_csv(Path(args.csv)))
    print(f"  {len(grid):,} grid slots, {grid['slot'].min():%Y-%m-%d}..{grid['slot'].max():%Y-%m-%d}")

    report = train_and_save(grid, out, MODEL_VERSION, valid_weeks=10)
    print("\nSingle-holdout backtest (DCA):")
    print_report(report)
    print(f"\nArtifacts written to {out}")


if __name__ == "__main__":
    main()
