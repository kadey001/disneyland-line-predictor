"""Phase 0 baseline: train the crowd-index + intraday quantile GBMs on
ride-data/disney_wait_times.csv and write servable artifacts, with a single
temporal-holdout backtest for a quick sanity read. For the full walk-forward
effectiveness evaluation, use backtest.py.

Usage:  .venv/Scripts/python train.py [--csv ../ride-data/disney_wait_times.csv]

Outputs models + metadata to ml/artifacts/. Temporal split only: the last
VALID_WEEKS weeks are held out, never shuffled.
"""

from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

from data import load_csv
from features import GRID_MINUTES, HORIZONS_MIN, INTRADAY_FEATURES, attach_intraday_features, build_grid, calendar_features, daily_crowd_aggregate, intraday_rows
from model import crowd_index_series, fit_crowd_index, fit_intraday_quantiles, horizon_metrics, predict_quantiles

VALID_WEEKS = 10
MODEL_VERSION = f"gbm-phase0-{datetime.now(timezone.utc):%Y%m%d}"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--csv", default=str(Path(__file__).parent.parent / "ride-data" / "disney_wait_times.csv"))
    args = ap.parse_args()

    artifacts = Path(__file__).parent / "artifacts"
    artifacts.mkdir(exist_ok=True)

    print("Loading CSV...")
    raw = load_csv(Path(args.csv))
    grid = build_grid(raw)
    print(f"  {len(raw):,} observations -> {len(grid):,} grid slots, "
          f"{grid['slot'].min():%Y-%m-%d}..{grid['slot'].max():%Y-%m-%d}")

    split_at = grid["slot"].max() - pd.Timedelta(weeks=VALID_WEEKS)
    print(f"Temporal split at {split_at:%Y-%m-%d} (last {VALID_WEEKS} weeks held out)")

    # ---- Stage 1: daily crowd index --------------------------------------
    daily = daily_crowd_aggregate(grid)
    daily_train = daily[pd.to_datetime(daily["date"]) <= split_at]
    crowd_model, stage1_train_pred = fit_crowd_index(daily_train)
    daily_valid = daily[pd.to_datetime(daily["date"]) > split_at]
    stage1_valid_pred = crowd_model.predict(calendar_features(daily_valid["date"]))
    stage1_valid_mae = float(np.mean(np.abs(stage1_valid_pred - daily_valid["daily_median_wait"])))
    print(f"Stage 1 (crowd index): valid MAE {stage1_valid_mae:.1f} min on {len(daily_valid)} held-out days")

    all_dates = pd.Series(sorted(daily["date"].unique()))
    crowd_index = crowd_index_series(crowd_model, stage1_train_pred, all_dates)

    # ---- Stage 2: intraday quantile models -------------------------------
    print("Building intraday rows...")
    rows = intraday_rows(grid, [0] + HORIZONS_MIN)
    rows = attach_intraday_features(rows, crowd_index)
    train = rows[rows["t0"] <= split_at]
    valid = rows[rows["t0"] > split_at]
    print(f"  train {len(train):,} rows, valid {len(valid):,} rows")
    models = fit_intraday_quantiles(train)

    # ---- Backtest (single holdout) ---------------------------------------
    y = valid["target_wait"].to_numpy()
    preds_all = predict_quantiles(models, valid)
    persistence = valid["posted_now"].to_numpy()

    report: dict = {"model_version": MODEL_VERSION, "split_at": str(split_at),
                    "stage1_valid_mae": round(stage1_valid_mae, 2), "horizons": {}}
    print(f"\n{'horizon':>8} {'n':>8} {'model MAE':>10} {'persist MAE':>12} {'improvement':>12} {'coverage':>10}")
    for h in HORIZONS_MIN:
        mask = (valid["horizon_min"] == h).to_numpy()
        if not mask.any():
            continue
        m = horizon_metrics(y[mask], {k: v[mask] for k, v in preds_all.items()}, persistence[mask])
        report["horizons"][h] = m
        print(f"{h:>7}m {m['n']:>8,} {m['model_mae']:>9.2f}m {m['baseline_mae']:>11.2f}m "
              f"{m['improvement_pct']:>11.1f}% {m['coverage_p25_p75']*100:>9.1f}%")

    # ---- Feature importance ----------------------------------------------
    imp = sorted(zip(INTRADAY_FEATURES, models["p50"].feature_importance(importance_type="gain")),
                 key=lambda kv: -kv[1])
    total = sum(v for _, v in imp) or 1
    report["feature_importance_p50"] = {k: round(float(v) / total, 4) for k, v in imp}
    print("\nTop features (P50, gain):")
    for k, v in imp[:6]:
        print(f"  {k:>20} {v / total * 100:5.1f}%")

    # ---- Persist artifacts ------------------------------------------------
    for name, m in models.items():
        m.save_model(str(artifacts / f"intraday_{name}.txt"))
    crowd_model.save_model(str(artifacts / "crowd_index.txt"))
    np.save(artifacts / "crowd_index_train_dist.npy", np.sort(stage1_train_pred))
    (artifacts / "backtest_report.json").write_text(json.dumps(report, indent=2))
    (artifacts / "metadata.json").write_text(json.dumps({
        "model_version": MODEL_VERSION,
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "features": INTRADAY_FEATURES,
        "horizons_min": HORIZONS_MIN,
        "grid_minutes": GRID_MINUTES,
        "ride_ids": sorted(rows["ride_id"].astype(str).unique()),
    }, indent=2))
    print(f"\nArtifacts written to {artifacts}")


if __name__ == "__main__":
    main()
