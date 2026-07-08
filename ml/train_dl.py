"""Disneyland Park baseline (Plan 2): train the same two-stage GBM as DCA, but
on our own live collection (ride_data_history via the public API), and write
servable artifacts to artifacts/dl/. Covers all 11 DL rides, including the four
no public dataset has.

Only ~8 weeks are dense (see live_data.DENSE_SINCE), so this uses a shorter
holdout than DCA. Per the walk-forward finding (see ml/README.md) the model
already beats persistence at the 2-4h horizons; short horizons will firm up as
the window grows toward the 3-month GBM bar (~mid-Aug 2026).

Usage:  .venv/Scripts/python train_dl.py [--refresh]
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
from pathlib import Path

from features import build_grid
from live_data import DENSE_SINCE, DL_RIDES, load_live
from trainer import print_report, train_and_save

MODEL_VERSION = f"gbm-dl-{datetime.now(timezone.utc):%Y%m%d}"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--refresh", action="store_true", help="re-pull from the API instead of cache")
    args = ap.parse_args()
    out = Path(__file__).parent / "artifacts" / "dl"

    print(f"Loading live DL data (since {DENSE_SINCE})...")
    grid = build_grid(load_live(refresh=args.refresh))
    span_weeks = (grid["slot"].max() - grid["slot"].min()).days / 7
    print(f"  {len(grid):,} grid slots over {len(DL_RIDES)} rides, "
          f"{grid['slot'].min():%Y-%m-%d}..{grid['slot'].max():%Y-%m-%d} ({span_weeks:.1f} weeks)")

    # ~8 weeks total; hold out the last 2 for the sanity read.
    report = train_and_save(grid, out, MODEL_VERSION, valid_weeks=2)
    print("\nSingle-holdout backtest (DL, last 2 weeks) — short horizons are weak by design:")
    print_report(report)
    print(f"\nArtifacts written to {out}")


if __name__ == "__main__":
    main()
