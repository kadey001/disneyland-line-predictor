"""Train + walk-forward backtest the v0 Disneyland climatology on our own live
collection (Plan 2). Proves the live -> model -> prediction path on real DL
rides — including the four Plan 3 can't cover — before the 3-month window opens
for the full GBM (~mid-Aug 2026).

Usage:  .venv/Scripts/python train_dl_v0.py [--refresh]
"""

from __future__ import annotations

import argparse
import json
import pickle
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

from features import HORIZONS_MIN, OPEN_HOUR, CLOSE_HOUR, attach_intraday_features, build_grid, daily_crowd_aggregate, intraday_rows
from live_data import DENSE_SINCE, DL_RIDES, RIDE_ID_TO_NAME, load_live
from model import crowd_index_series, fit_crowd_index, fit_intraday_quantiles, horizon_metrics, predict_quantiles
from model_v0 import V0Climatology

PACIFIC = ZoneInfo("America/Los_Angeles")
MODEL_VERSION = f"dl-v0-climatology-{datetime.now(timezone.utc):%Y%m%d}"


def walk_forward(grid: pd.DataFrame, rows: pd.DataFrame, init_weeks=4, test_weeks=2, step_weeks=2) -> list[dict]:
    """Two model arms scored against the persistence baseline on each fold:
      - clim : the v0 day-tier x time-of-day climatology (ignores current wait)
      - gbm  : the DCA-style quantile GBM (uses posted_now + trend + tod + crowd)
    Both trained only on data up to each cutoff."""
    start, end = grid["slot"].min(), grid["slot"].max()
    daily = daily_crowd_aggregate(grid)
    all_dates = pd.Series(sorted(daily["date"].unique()))
    cutoff = start + pd.Timedelta(weeks=init_weeks)
    folds = []
    while cutoff + pd.Timedelta(weeks=test_weeks) <= end + pd.Timedelta(days=1):
        test_end = cutoff + pd.Timedelta(weeks=test_weeks)
        valid_mask = (rows["t0"] > cutoff) & (rows["t0"] <= test_end)
        valid = rows[valid_mask]
        if not len(valid):
            cutoff += pd.Timedelta(weeks=step_weeks)
            continue
        y = valid["target_wait"].to_numpy()
        persist = valid["posted_now"].to_numpy()

        # arm 1: climatology
        clim = V0Climatology().fit(grid[grid["slot"] <= cutoff])
        cp = clim.predict(valid["ride_id"], valid["target_time"])
        clim_preds = {k: cp[k].to_numpy() for k in ("p25", "p50", "p75")}

        # arm 2: DCA-style GBM (crowd index + intraday quantiles)
        crowd_model, s1 = fit_crowd_index(daily[pd.to_datetime(daily["date"]) <= cutoff])
        idx = crowd_index_series(crowd_model, s1, all_dates)
        feat = attach_intraday_features(rows, idx)
        gbm = fit_intraday_quantiles(feat[feat["t0"] <= cutoff])
        gp = predict_quantiles(gbm, feat[valid_mask])

        fold = {"train_end": f"{cutoff:%Y-%m-%d}", "test_end": f"{test_end:%Y-%m-%d}",
                "valid_rows": int(len(valid)), "horizons": {}}
        for h in HORIZONS_MIN:
            m = (valid["horizon_min"] == h).to_numpy()
            if not m.any():
                continue
            fold["horizons"][h] = {
                "clim": horizon_metrics(y[m], {k: v[m] for k, v in clim_preds.items()}, persist[m]),
                "gbm": horizon_metrics(y[m], {k: v[m] for k, v in gp.items()}, persist[m]),
            }
        folds.append(fold)
        cutoff += pd.Timedelta(weeks=step_weeks)
    return folds


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--refresh", action="store_true", help="re-pull from the API instead of cache")
    args = ap.parse_args()
    artifacts = Path(__file__).parent / "artifacts"
    artifacts.mkdir(exist_ok=True)

    print(f"Loading live DL data (since {DENSE_SINCE})...")
    raw = load_live(refresh=args.refresh)
    grid = build_grid(raw)
    span = (grid["slot"].max() - grid["slot"].min()).days
    print(f"  {len(raw):,} obs -> {len(grid):,} grid slots across {len(DL_RIDES)} rides, "
          f"{grid['slot'].min():%Y-%m-%d}..{grid['slot'].max():%Y-%m-%d} ({span/7:.1f} weeks)")

    rows = intraday_rows(grid, [0] + HORIZONS_MIN)

    # ---- Walk-forward backtest: climatology vs GBM vs persistence --------
    print("\nWalk-forward (init 4w, test 2w, step 2w) — improvement vs persistence:")
    folds = walk_forward(grid, rows)
    print(f"  {'fold':>18} {'h':>5} {'persist':>8} {'clim':>16} {'gbm':>16}")
    agg = {a: {h: [] for h in HORIZONS_MIN} for a in ("clim", "gbm")}
    for f in folds:
        for h in HORIZONS_MIN:
            if h not in f["horizons"]:
                continue
            c, g = f["horizons"][h]["clim"], f["horizons"][h]["gbm"]
            agg["clim"][h].append(c["improvement_pct"])
            agg["gbm"][h].append(g["improvement_pct"])
            fold_lbl = f"{f['train_end']}->{f['test_end'][5:]}"
            print(f"  {fold_lbl:>18} {h:>4}m {c['baseline_mae']:>7.2f}m "
                  f"{c['model_mae']:>7.2f}m {c['improvement_pct']:>+6.1f}% "
                  f"{g['model_mae']:>7.2f}m {g['improvement_pct']:>+6.1f}%")
    print("\n  mean improvement vs persistence (climatology / GBM):")
    for h in HORIZONS_MIN:
        if agg["gbm"][h]:
            print(f"    {h:>3}m:  clim {np.mean(agg['clim'][h]):>+6.1f}%   "
                  f"gbm {np.mean(agg['gbm'][h]):>+6.1f}%  (gbm worst fold {np.min(agg['gbm'][h]):>+6.1f}%)")

    # ---- Fit final model on all data + persist ---------------------------
    final = V0Climatology().fit(grid)
    with open(artifacts / "dl_v0.pkl", "wb") as fh:
        pickle.dump(final, fh)
    report = {"model_version": MODEL_VERSION, "trained_at": datetime.now(timezone.utc).isoformat(),
              "since": DENSE_SINCE, "grid_slots": int(len(grid)), "span_weeks": round(span / 7, 1),
              "ride_ids": sorted(grid["ride_id"].unique()), "folds": folds,
              "mean_improvement_pct": {
                  arm: {h: round(float(np.mean(agg[arm][h])), 2) for h in HORIZONS_MIN if agg[arm][h]}
                  for arm in ("clim", "gbm")}}
    (artifacts / "dl_v0_report.json").write_text(json.dumps(report, indent=2, default=str))
    print(f"\nSaved model -> {artifacts/'dl_v0.pkl'}, report -> {artifacts/'dl_v0_report.json'}")

    # ---- Sample: predict Big Thunder's typical curve for today -----------
    bt = DL_RIDES["Big Thunder Mountain Railroad"]
    today = datetime.now(PACIFIC).date()
    times = [datetime(today.year, today.month, today.day, h, 0, tzinfo=PACIFIC).replace(tzinfo=None)
             for h in range(OPEN_HOUR + 2, CLOSE_HOUR, 2)]
    tdf = pd.DataFrame({"ride_id": [bt] * len(times), "t": times})
    p = final.predict(tdf["ride_id"], tdf["t"])
    print(f"\nBig Thunder Mountain Railroad — v0 typical wait for {today:%A %Y-%m-%d}:")
    print(f"  {'time':>7} {'P25':>5} {'P50':>5} {'P75':>5}")
    for i, t in enumerate(times):
        print(f"  {t:%H:%M} {p['p25'].iloc[i]:>5.0f} {p['p50'].iloc[i]:>5.0f} {p['p75'].iloc[i]:>5.0f}")


if __name__ == "__main__":
    main()
