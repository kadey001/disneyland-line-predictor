# Phase 0 prediction model

Implements the Phase 0 baseline from
[docs/crowdsourced-wait-times-design.md](../docs/crowdsourced-wait-times-design.md)
(§9, §12): a two-stage LightGBM pipeline that predicts posted wait times and
writes them to the `ride_prediction` table for `wait-times-api` to serve.

- **Stage 1 — daily crowd index**: GBM regressing the park-wide daily median
  posted wait on calendar features (day-of-week, cyclical day-of-year, CA
  holiday flags, school-break windows). Output is percentile-ranked against
  the training distribution into a stable 0–10 index. Not trained on
  `attendance.csv` (no Disney parks in it — §9.2).
- **Stage 2 — intraday quantile GBMs**: three LightGBM quantile models
  (P25/P50/P75) predicting the posted wait at `t0 + horizon` from the posted
  wait and 60-min trend at `t0`, time-of-day, calendar features, ride id, and
  the crowd index. Horizon (30/60/120/240 min) is a feature.

Trained on `ride-data/disney_wait_times.csv` (DCA, Jul 2024–Jun 2025,
~120k grid slots over the 6 filtered rides). Disneyland Park has no historical
CSV; it joins once live `ride_data_history` is deep enough.

## Usage

```sh
python -m venv .venv
.venv/Scripts/pip install -r requirements.txt

# Train + backtest (writes artifacts/ and prints the report)
.venv/Scripts/python train.py

# Batch prediction job — run every ~15 min during park hours
DATABASE_URL=postgres://... .venv/Scripts/python predict.py
```

## Backtest (temporal split, last 10 weeks held out)

Exit criterion (§12 Phase 0): beat posted-as-prediction on backtests. Met at
every horizon. (The second baseline, the upstream forecast, is not present in
the CSV and can only be compared once live `forecast` history accumulates.)

| Horizon | Model MAE | Persistence MAE | Improvement | P25–P75 coverage |
|---|---|---|---|---|
| 30 min | 11.60 | 12.49 | 7.1% | 48.9% |
| 60 min | 13.43 | 16.68 | 19.5% | 47.5% |
| 120 min | 14.47 | 20.37 | 29.0% | 49.2% |
| 240 min | 15.66 | 24.38 | 35.8% | 49.8% |

Coverage ≈ 50% means the P25–P75 interval is calibrated. Backtests are
temporal-split only — never random splits on time series (§9.6).

## Notes

- `inflated_flag` and `drop_soon_score` are Phase 2/3 outputs; `predict.py`
  writes `false` / `0.0` placeholders.
- Model artifacts and the venv are gitignored; retrain locally with one
  command. Where this trains long-term (Cloud Run Job vs. Vertex AI) is still
  an open decision in the adoption plan.
