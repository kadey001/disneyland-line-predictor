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
CSV; it trains instead on our own live collection — see "Disneyland Park" below.

## Two bundles, one serving path

There are two trained model **bundles**, each written to its own artifacts dir:

| Bundle | Trainer | Source | Artifacts | Rides |
|---|---|---|---|---|
| DCA | `train.py` | `ride-data/disney_wait_times.csv` | `artifacts/dca/` | 6 |
| DL | `train_dl.py` | live `ride_data_history` (Plan 2) | `artifacts/dl/` | 11 |

`predict.py` loads both, reads the last ~2h of `ride_data_history` per ride,
and upserts a forward P25/P50/P75 curve into `ride_prediction`. The
`wait-times-api` serves those rows as `groupedPredictions` on `/wait-times`
(same supplementary, degrade-gracefully join as the measured-wait rollups), and
the web ride-detail "Predicted wait ahead" panel renders the P50 line.

```sh
python train.py            # DCA  -> artifacts/dca/
python train_dl.py         # DL   -> artifacts/dl/  (--refresh to re-pull)
python predict.py --dry-run          # print forecasts (sources live waits from the API)
DATABASE_URL=... python predict.py   # upsert ride_prediction for both bundles
```

Verified end-to-end locally against a Postgres with the Prisma schema applied
(seed `ride_data_history` → `predict.py` → `wait-times-api` join → the web
panel shows a Disneyland-ride forecast).

## Disneyland Park (Plan 2 — our own live collection)

Disneyland's 11 filtered rides have no public dataset with both current wait
levels and the modern attractions (Rise of the Resistance, Tiana's, Runaway
Railway, Smugglers Run). Instead we train on our own `ride_data_history`, pulled
via the public `wait-times-api` (`live_data.py`, no DB needed). Collection is
continuously dense only from **~2026-05-08** (`DENSE_SINCE`; Dec 2025–Apr 2026
is a collection gap), so ~8 weeks are usable today — past the design doc's
day-of-week threshold, ~1 month short of its 3-month GBM bar (clears ~mid-Aug
2026 if collection stays continuous).

`train_dl_v0.py` walk-forward backtests two model arms on that data, both vs the
persistence baseline:

| Horizon | Climatology (`model_v0.py`) | **GBM** (same recipe as DCA) |
|---|---|---|
| 30 min | −75% | −13% |
| 60 min | −54% | −2% (tie) |
| 120 min | −30% | **+11%** (worst fold +3.5%) |
| 240 min | −5% | **+26%** (worst fold +19.5%) |

Findings:

- **The GBM already beats persistence at the 2–4h planning horizons on 8 weeks
  of our own data**, for all 11 rides including the four no external dataset
  covers — the same shape as DCA (edge grows with horizon; ~tie at short range
  where the current posted wait is near-optimal). This validates Plan 2's whole
  live→model path ahead of the 3-month mark. Short horizons should firm up as
  the window grows.
- **A pure climatology loses to persistence everywhere** — it ignores the
  current wait, and recent DL waits are stable enough (persistence MAE 7–14 min)
  that the current number is very hard to beat. So climatology is *not* a
  "predicted wait ahead" model. Its one real use is the **horizon-free
  "typical wait / best time to ride"** surface (design doc Problem C), where
  there is no current number to persist — `train_dl_v0.py` prints Big Thunder's
  typical daily curve as a demo of that.

Run: `.venv/Scripts/python train_dl_v0.py [--refresh]` (caches the API pull
under `artifacts/`).

## Usage

```sh
python -m venv .venv
.venv/Scripts/pip install -r requirements.txt

# Train + single-holdout sanity backtest (writes artifacts/, prints the report)
.venv/Scripts/python train.py

# Full walk-forward (rolling-origin) evaluation across the whole year
.venv/Scripts/python backtest.py

# Batch prediction job — run every ~15 min during park hours
DATABASE_URL=postgres://... .venv/Scripts/python predict.py
```

## Effectiveness

Two backtests, both temporal-only (never random splits on a time series — §9.6):
`train.py` holds out the last 10 weeks once; `backtest.py` does the honest
version — 5 expanding-window folds (train ≥18w → test the next 6w, step 6w),
retraining the full pipeline each fold so we see whether the edge is stable
across the year or an artifact of one window.

### Walk-forward summary (5 folds, mean across folds)

| Horizon | Model MAE | Persistence MAE | vs persistence (mean) | Worst fold | vs climatology | Coverage |
|---|---|---|---|---|---|---|
| 30 min | 11.32 | 11.78 | +3.7% | **−2.7%** | +37% | 47% |
| 60 min | 13.18 | 15.53 | +14.6% | +7.1% | +30% | 45% |
| 120 min | 14.33 | 18.93 | +23.5% | +10.6% | +28% | 45% |
| 240 min | 15.60 | 22.34 | +29.1% | +14.4% | +18% | 44% |

What this says, honestly:

- **The model's value is at planning horizons (60 min+), and it is robust
  there** — it beats posted-as-prediction in *every* fold at 60/120/240 min,
  and the edge widens with horizon (persistence decays as the posted number goes
  stale; the model doesn't). This is the "predicted wait ahead / best time to
  ride" use case, and it clears the §12 Phase 0 exit criterion vs. baseline (a).
- **At 30 min it's a wash** — roughly tied with persistence, slightly *worse* in
  2 of 5 folds. Expected: at short range the current posted wait is already a
  near-optimal predictor, so there's little to add. Don't ship a 30-min forecast
  as an improvement; just show the live number there.
- **It beats a climatology lookup (ride × day-of-week × target-hour) at every
  horizon and fold (+18–37%)**, strongest at short range — confirming the GBM
  genuinely uses the live posted signal, not just a seasonal average.
- **Caveat — intervals run slightly narrow:** P25–P75 coverage averages ~44–47%
  vs. the 50% target (the single holdout looked calibrated at ~50% only because
  it landed on a favorable window). The bands are mildly overconfident; widen
  the trained quantiles (e.g. P15/P85) or add data before leaning on them.

The second design-doc baseline (upstream forecast) isn't in the CSV and needs
live `forecast` history to compare.

Full per-fold numbers: `artifacts/walkforward_report.json`.

## Notes

- `inflated_flag` and `drop_soon_score` are Phase 2/3 outputs; `predict.py`
  writes `false` / `0.0` placeholders.
- Model artifacts and the venv are gitignored; retrain locally with one
  command. Where this trains long-term (Cloud Run Job vs. Vertex AI) is still
  an open decision in the adoption plan.
