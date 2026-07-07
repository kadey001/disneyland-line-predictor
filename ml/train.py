"""Phase 0 baseline: train the crowd-index + intraday quantile GBMs on
ride-data/disney_wait_times.csv and backtest against the persistence baseline
(posted-as-prediction), per docs/crowdsourced-wait-times-design.md section 9.

Usage:  .venv/Scripts/python train.py [--csv ../ride-data/disney_wait_times.csv]

Outputs models + metadata to ml/artifacts/ and prints a backtest report.
Temporal split only: the last VALID_WEEKS weeks are held out, never shuffled.
"""

from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd

from features import (
    GRID_MINUTES,
    HORIZONS_MIN,
    INTRADAY_FEATURES,
    attach_intraday_features,
    build_grid,
    calendar_features,
    daily_crowd_aggregate,
    intraday_rows,
)
from rides import CSV_NAME_TO_RIDE_ID

VALID_WEEKS = 10
QUANTILES = {"p25": 0.25, "p50": 0.50, "p75": 0.75}
MODEL_VERSION = f"gbm-phase0-{datetime.now(timezone.utc):%Y%m%d}"

LGB_PARAMS = dict(
    objective="quantile",
    learning_rate=0.05,
    num_leaves=63,
    min_data_in_leaf=100,
    feature_fraction=0.9,
    bagging_fraction=0.8,
    bagging_freq=1,
    verbosity=-1,
)


def load_csv(path: Path) -> pd.DataFrame:
    df = pd.read_csv(path, usecols=["Ride", "Wait Time", "Local Time"])
    df = df[df["Ride"].isin(CSV_NAME_TO_RIDE_ID)].copy()
    df["ride_id"] = df["Ride"].map(CSV_NAME_TO_RIDE_ID)
    df["observed_at"] = pd.to_datetime(df["Local Time"], utc=True, format="mixed")
    df = df.rename(columns={"Wait Time": "wait_min"})[["ride_id", "observed_at", "wait_min"]]
    df = df.dropna(subset=["wait_min"])
    return df


def crowd_index_from_model(model: lgb.Booster, train_pred: np.ndarray, dates: pd.Series) -> pd.Series:
    """Map stage-1 predictions to a 0-10 index via the training distribution's
    percentile rank, so '8/10 crowd day' is stable across retrains."""
    feats = calendar_features(dates)
    pred = model.predict(feats)
    ranks = np.searchsorted(np.sort(train_pred), pred) / max(len(train_pred), 1)
    return pd.Series(np.round(ranks * 10, 1), index=pd.Index(dates))


def pinball_loss(y: np.ndarray, pred: np.ndarray, q: float) -> float:
    diff = y - pred
    return float(np.mean(np.maximum(q * diff, (q - 1) * diff)))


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
    cal_train = calendar_features(daily_train["date"])
    crowd_model = lgb.train(
        {**LGB_PARAMS, "objective": "regression", "min_data_in_leaf": 20},
        lgb.Dataset(cal_train, label=daily_train["daily_median_wait"]),
        num_boost_round=300,
    )
    stage1_train_pred = crowd_model.predict(cal_train)
    stage1_mae = float(np.mean(np.abs(stage1_train_pred - daily_train["daily_median_wait"])))
    daily_valid = daily[pd.to_datetime(daily["date"]) > split_at]
    stage1_valid_pred = crowd_model.predict(calendar_features(daily_valid["date"]))
    stage1_valid_mae = float(np.mean(np.abs(stage1_valid_pred - daily_valid["daily_median_wait"])))
    print(f"Stage 1 (crowd index): train MAE {stage1_mae:.1f} min, valid MAE {stage1_valid_mae:.1f} min "
          f"on {len(daily_valid)} held-out days")

    # Crowd index for every date, from calendar features only (no leakage:
    # the model saw only training days, and inputs are pure calendar).
    all_dates = pd.Series(sorted(daily["date"].unique()))
    crowd_index = crowd_index_from_model(crowd_model, stage1_train_pred, all_dates)

    # ---- Stage 2: intraday quantile models -------------------------------
    print("Building intraday rows...")
    rows = intraday_rows(grid, [0] + HORIZONS_MIN)
    rows = attach_intraday_features(rows, crowd_index)
    train = rows[rows["t0"] <= split_at]
    valid = rows[rows["t0"] > split_at]
    print(f"  train {len(train):,} rows, valid {len(valid):,} rows")

    models: dict[str, lgb.Booster] = {}
    for name, q in QUANTILES.items():
        models[name] = lgb.train(
            {**LGB_PARAMS, "alpha": q},
            lgb.Dataset(train[INTRADAY_FEATURES], label=train["target_wait"],
                        categorical_feature=["ride_id"]),
            num_boost_round=600,
        )

    # ---- Backtest ---------------------------------------------------------
    y = valid["target_wait"].to_numpy()
    preds = {name: m.predict(valid[INTRADAY_FEATURES]) for name, m in models.items()}
    persistence = valid["posted_now"].to_numpy()

    report: dict = {
        "model_version": MODEL_VERSION,
        "split_at": str(split_at),
        "stage1_valid_mae": round(stage1_valid_mae, 2),
        "horizons": {},
    }
    print(f"\n{'horizon':>8} {'n':>8} {'model MAE':>10} {'persist MAE':>12} {'improvement':>12} {'coverage P25-P75':>17}")
    for h in HORIZONS_MIN:
        mask = (valid["horizon_min"] == h).to_numpy()
        if not mask.any():
            continue
        mae_model = float(np.mean(np.abs(preds["p50"][mask] - y[mask])))
        mae_persist = float(np.mean(np.abs(persistence[mask] - y[mask])))
        cover = float(np.mean((y[mask] >= preds["p25"][mask]) & (y[mask] <= preds["p75"][mask])))
        pin50 = pinball_loss(y[mask], preds["p50"][mask], 0.5)
        improv = 1 - mae_model / mae_persist if mae_persist else 0.0
        report["horizons"][h] = {
            "n": int(mask.sum()),
            "model_mae": round(mae_model, 2),
            "persistence_mae": round(mae_persist, 2),
            "improvement_pct": round(improv * 100, 1),
            "coverage_p25_p75": round(cover, 3),
            "pinball_p50": round(pin50, 3),
        }
        print(f"{h:>7}m {mask.sum():>8,} {mae_model:>9.2f}m {mae_persist:>11.2f}m {improv*100:>11.1f}% {cover*100:>16.1f}%")

    # ---- Feature importance (interpretability, section 9.1) ---------------
    imp = sorted(
        zip(INTRADAY_FEATURES, models["p50"].feature_importance(importance_type="gain")),
        key=lambda kv: -kv[1],
    )
    total = sum(v for _, v in imp) or 1
    report["feature_importance_p50"] = {k: round(float(v) / total, 4) for k, v in imp}
    print("\nTop features (P50, gain):")
    for k, v in imp[:6]:
        print(f"  {k:>20} {v / total * 100:5.1f}%")

    # ---- Persist artifacts -------------------------------------------------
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
