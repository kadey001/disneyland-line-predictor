"""Shared train-and-save routine for the two-stage GBM, used by both train.py
(DCA, from the CSV) and train_dl.py (Disneyland, from our live collection).
Keeps one definition of the artifact layout so the predict job can load either
bundle the same way.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

from features import GRID_MINUTES, HORIZONS_MIN, INTRADAY_FEATURES, attach_intraday_features, calendar_features, daily_crowd_aggregate, intraday_rows
from model import crowd_index_series, fit_crowd_index, fit_intraday_quantiles, horizon_metrics, predict_quantiles


def train_and_save(grid: pd.DataFrame, out_dir: Path, model_version: str, valid_weeks: int = 10) -> dict:
    """Train stage-1 crowd index + stage-2 quantile GBMs on `grid` (ride_id,
    slot, wait_min), write artifacts to out_dir, and return a single-holdout
    backtest report. `valid_weeks` is held out at the tail for the sanity read."""
    out_dir.mkdir(parents=True, exist_ok=True)
    split_at = grid["slot"].max() - pd.Timedelta(weeks=valid_weeks)

    # Stage 1: daily crowd index (fit on training days only).
    daily = daily_crowd_aggregate(grid)
    daily_train = daily[pd.to_datetime(daily["date"]) <= split_at]
    crowd_model, s1_train_pred = fit_crowd_index(daily_train)
    all_dates = pd.Series(sorted(daily["date"].unique()))
    crowd_index = crowd_index_series(crowd_model, s1_train_pred, all_dates)

    # Stage 2: intraday quantile GBMs.
    rows = attach_intraday_features(intraday_rows(grid, [0] + HORIZONS_MIN), crowd_index)
    train = rows[rows["t0"] <= split_at]
    valid = rows[rows["t0"] > split_at]
    models = fit_intraday_quantiles(train)

    # Single-holdout backtest vs persistence.
    y = valid["target_wait"].to_numpy()
    preds = predict_quantiles(models, valid)
    persistence = valid["posted_now"].to_numpy()
    report: dict = {"model_version": model_version, "split_at": str(split_at), "horizons": {}}
    for h in HORIZONS_MIN:
        m = (valid["horizon_min"] == h).to_numpy()
        if m.any():
            report["horizons"][h] = horizon_metrics(y[m], {k: v[m] for k, v in preds.items()}, persistence[m])

    imp = sorted(zip(INTRADAY_FEATURES, models["p50"].feature_importance(importance_type="gain")), key=lambda kv: -kv[1])
    total = sum(v for _, v in imp) or 1
    report["feature_importance_p50"] = {k: round(float(v) / total, 4) for k, v in imp}

    # Persist artifacts.
    for name, m in models.items():
        m.save_model(str(out_dir / f"intraday_{name}.txt"))
    crowd_model.save_model(str(out_dir / "crowd_index.txt"))
    np.save(out_dir / "crowd_index_train_dist.npy", np.sort(s1_train_pred))
    (out_dir / "backtest_report.json").write_text(json.dumps(report, indent=2))
    (out_dir / "metadata.json").write_text(json.dumps({
        "model_version": model_version,
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "features": INTRADAY_FEATURES,
        "horizons_min": HORIZONS_MIN,
        "grid_minutes": GRID_MINUTES,
        "ride_ids": sorted(rows["ride_id"].astype(str).unique()),
    }, indent=2))
    return report


def print_report(report: dict) -> None:
    print(f"  {'horizon':>8} {'model MAE':>10} {'persist MAE':>12} {'improvement':>12} {'coverage':>10}")
    for h, m in report["horizons"].items():
        print(f"  {int(h):>7}m {m['model_mae']:>9.2f}m {m['baseline_mae']:>11.2f}m "
              f"{m['improvement_pct']:>11.1f}% {m['coverage_p25_p75']*100:>9.1f}%")
