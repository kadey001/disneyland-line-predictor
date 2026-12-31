"""Walk-forward (rolling-origin) backtest for the Phase 0 model.

A single holdout (train.py) can be lucky. This retrains the full two-stage
pipeline at several expanding-window cutoffs and tests each on the next slice of
*future* weeks — the section 9.6 discipline (temporal splits only) applied
repeatedly, so we can see whether the edge over the posted-as-prediction
baseline is stable across the year or an artifact of one window.

Two baselines per horizon:
  - persistence  : posted wait now == prediction (design doc baseline (a))
  - climatology  : median historical wait for (ride, day-of-week, target hour)
                   from the training window — a lookup table. Beating this shows
                   the GBM learns more than a seasonal average.

Usage:  .venv/Scripts/python backtest.py [--init-weeks 18] [--test-weeks 6] [--step-weeks 6]
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd

from data import load_csv
from features import HORIZONS_MIN, attach_intraday_features, build_grid, daily_crowd_aggregate, intraday_rows
from model import crowd_index_series, fit_crowd_index, fit_intraday_quantiles, horizon_metrics, predict_quantiles


def climatology_baseline(train: pd.DataFrame, valid: pd.DataFrame) -> np.ndarray:
    """Median training wait keyed by (ride_id, day_of_week, target hour); falls
    back to posted-now where a key is unseen. Horizon-independent by design."""
    key = ["ride_id", "day_of_week", "target_hour"]
    table = train.groupby(key, observed=True)["target_wait"].median()
    looked_up = valid.set_index(key).index.map(table)
    out = pd.Series(looked_up, index=valid.index).astype(float)
    return out.fillna(valid["posted_now"]).to_numpy()


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--csv", default=str(Path(__file__).parent.parent / "ride-data" / "disney_wait_times.csv"))
    ap.add_argument("--init-weeks", type=int, default=18, help="first training window")
    ap.add_argument("--test-weeks", type=int, default=6, help="held-out slice per fold")
    ap.add_argument("--step-weeks", type=int, default=6, help="cutoff advance per fold")
    args = ap.parse_args()

    print("Loading CSV...")
    raw = load_csv(Path(args.csv))
    grid = build_grid(raw)
    daily = daily_crowd_aggregate(grid)
    start, end = grid["slot"].min(), grid["slot"].max()
    print(f"  {len(grid):,} grid slots, {start:%Y-%m-%d}..{end:%Y-%m-%d} "
          f"({(end - start).days / 7:.0f} weeks)")

    # Build supervised rows once; per fold we only swap the crowd_index column
    # and re-slice by t0, so calendar features aren't recomputed each fold.
    rows = intraday_rows(grid, [0] + HORIZONS_MIN)
    rows = attach_intraday_features(rows, pd.Series(dtype=float))  # crowd_index -> 5.0 placeholder
    rows["target_date"] = rows["target_time"].dt.date
    rows["target_hour"] = rows["target_time"].dt.hour
    all_dates = pd.Series(sorted(daily["date"].unique()))

    # Expanding-window cutoffs: train on [start, cutoff], test on the next
    # test-weeks, advancing by step-weeks until the test slice runs past the end.
    cutoffs = []
    cutoff = start + pd.Timedelta(weeks=args.init_weeks)
    while cutoff + pd.Timedelta(weeks=args.test_weeks) <= end + pd.Timedelta(days=1):
        cutoffs.append(cutoff)
        cutoff += pd.Timedelta(weeks=args.step_weeks)
    print(f"{len(cutoffs)} folds (init {args.init_weeks}w, test {args.test_weeks}w, step {args.step_weeks}w)\n")

    fold_reports = []
    for i, cutoff in enumerate(cutoffs, 1):
        test_end = cutoff + pd.Timedelta(weeks=args.test_weeks)

        # Stage 1 on training days only; index all days from the train distribution.
        daily_train = daily[pd.to_datetime(daily["date"]) <= cutoff]
        crowd_model, s1_pred = fit_crowd_index(daily_train)
        idx = crowd_index_series(crowd_model, s1_pred, all_dates)
        rows["crowd_index"] = rows["target_date"].map(idx).fillna(5.0)

        train = rows[rows["t0"] <= cutoff]
        valid = rows[(rows["t0"] > cutoff) & (rows["t0"] <= test_end)]
        models = fit_intraday_quantiles(train)
        preds = predict_quantiles(models, valid)

        y = valid["target_wait"].to_numpy()
        persistence = valid["posted_now"].to_numpy()
        clim = climatology_baseline(train, valid)

        fold = {"fold": i, "train_end": f"{cutoff:%Y-%m-%d}", "test_end": f"{test_end:%Y-%m-%d}",
                "train_rows": int(len(train)), "valid_rows": int(len(valid)), "horizons": {}}
        print(f"Fold {i}: train<= {cutoff:%Y-%m-%d} ({len(train):,} rows), "
              f"test -> {test_end:%Y-%m-%d} ({len(valid):,} rows)")
        print(f"  {'h':>5} {'model':>8} {'persist':>8} {'clim':>8} {'vs persist':>11} {'vs clim':>9} {'cover':>7}")
        for h in HORIZONS_MIN:
            m = (valid["horizon_min"] == h).to_numpy()
            if not m.any():
                continue
            met = horizon_metrics(y[m], {k: v[m] for k, v in preds.items()}, persistence[m])
            clim_mae = float(np.mean(np.abs(clim[m] - y[m])))
            met["climatology_mae"] = round(clim_mae, 3)
            met["improvement_vs_clim_pct"] = round((1 - met["model_mae"] / clim_mae) * 100, 2) if clim_mae else 0.0
            fold["horizons"][h] = met
            print(f"  {h:>4}m {met['model_mae']:>7.2f} {met['baseline_mae']:>8.2f} {clim_mae:>8.2f} "
                  f"{met['improvement_pct']:>10.1f}% {met['improvement_vs_clim_pct']:>8.1f}% "
                  f"{met['coverage_p25_p75']*100:>6.1f}%")
        fold_reports.append(fold)
        print()

    # ---- Aggregate across folds (equal-weighted; folds are ~equal size) ----
    print("=" * 72)
    print("SUMMARY across folds (mean, and worst fold):")
    print(f"  {'h':>5} {'model MAE':>10} {'persist MAE':>12} {'vs persist':>12} {'worst':>8} {'cover':>7}")
    summary = {}
    for h in HORIZONS_MIN:
        per = [f["horizons"][h] for f in fold_reports if h in f["horizons"]]
        if not per:
            continue
        imp = [p["improvement_pct"] for p in per]
        cov = [p["coverage_p25_p75"] for p in per]
        summary[h] = {
            "folds": len(per),
            "mean_model_mae": round(float(np.mean([p["model_mae"] for p in per])), 3),
            "mean_persistence_mae": round(float(np.mean([p["baseline_mae"] for p in per])), 3),
            "mean_climatology_mae": round(float(np.mean([p["climatology_mae"] for p in per])), 3),
            "mean_improvement_vs_persist_pct": round(float(np.mean(imp)), 2),
            "worst_fold_improvement_pct": round(float(np.min(imp)), 2),
            "mean_improvement_vs_clim_pct": round(float(np.mean([p["improvement_vs_clim_pct"] for p in per])), 2),
            "mean_coverage_p25_p75": round(float(np.mean(cov)), 3),
        }
        s = summary[h]
        print(f"  {h:>4}m {s['mean_model_mae']:>9.2f}m {s['mean_persistence_mae']:>11.2f}m "
              f"{s['mean_improvement_vs_persist_pct']:>11.1f}% {s['worst_fold_improvement_pct']:>7.1f}% "
              f"{s['mean_coverage_p25_p75']*100:>6.1f}%")

    beats = all(s["worst_fold_improvement_pct"] > 0 for s in summary.values())
    print(f"\nBeats persistence in EVERY fold at EVERY horizon: {'YES' if beats else 'NO'}")

    out = Path(__file__).parent / "artifacts"
    out.mkdir(exist_ok=True)
    (out / "walkforward_report.json").write_text(json.dumps(
        {"params": vars(args), "folds": fold_reports, "summary": summary,
         "beats_persistence_every_fold": beats}, indent=2, default=str))
    print(f"Report written to {out / 'walkforward_report.json'}")


if __name__ == "__main__":
    main()
