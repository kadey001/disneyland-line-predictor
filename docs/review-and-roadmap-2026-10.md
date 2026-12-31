# Project review & roadmap — October 2026

A whole-project review (web, mobile, Go services, ML pipeline, docs) as of
2026-10-17 on `prediction-model`. Part 1 records what was fixed in this pass.
Part 2 lists the known issues that are still open. Part 3 is the prediction
roadmap, and Part 4 is the product/platform roadmap. Part 5 suggests an order.

Ground truth used for this review (live, 2026-10-17 ~22:15 PT):

- Collection is healthy. `ride_data_history` has dense Disneyland data from
  2026-05-08 to now: **~23 weeks**, past the design doc's 3-month GBM bar.
- **No prediction job runs in production.** `groupedPredictions` is empty for
  every ride, so the "Predicted wait ahead" panel never renders for real
  users. The deployed DL bundle in `ml/artifacts/dl` is `gbm-dl-20260708`,
  trained on ~8 weeks.
- `docs/prediction-methods-explainer.md` §6 lists the GBM forecast as
  "Implemented, backtested, in UI". That is true locally but not in
  production. Fix the doc or (better) ship Stage 2.

---

## Part 1 — Bugs fixed in this pass

| # | Severity | Where | Bug | Fix |
|---|---|---|---|---|
| 1 | **Major** | `src/app/api/ride-wait-times/route.ts` | The upstream fetch used Next's Data Cache (`next: { revalidate }`), which is stale-while-revalidate: after a quiet period the first request gets the **last body ever cached**. The route then pinned that body in its 60 s memory cache with a fresh `_cachedAt`. Observed live: the overview served `lastUpdated = 2026-07-01` waits as current, 3½ months stale, with every ride shown as Open. | Upstream fetch is now `cache: 'no-store'`. The route's own TTL cache and CDN `s-maxage` already do the caching. |
| 2 | **Major** | `src/hooks/use-wait-times-data.ts` | Pages are ISR (`revalidate = 30`, also SWR), so a first visitor after a lull gets old SSR `initialData`. The client didn't fetch until the first 90 s poll. | One silent refresh on mount when seeded from SSR. |
| 3 | Major | `live-data-collector-service` | `/collect`, `/observations` and `/rollup` each opened a **new pgx pool per request** (TCP+TLS+auth every call). A burst of mobile uploads (a day of journeys flushed on reconnect) could exhaust `db-f1-micro`'s small connection limit, which the wait-times-api shares. | Lazily-created process-wide pool (`pool.go`) that retries if the first connect fails. Repos gained `…WithPool` constructors with borrowed-pool `Close` semantics. |
| 4 | Medium | `ride_prediction_repository.go` | No freshness bound: if the predict job stopped, up to 4 h-old forecasts kept being served. Those are anchored on a posted wait from hours ago. | Only rows with `computed_at` < 60 min old (`PredictionMaxAge`) are served. A stalled job now means no forecast rather than a wrong one. |
| 5 | Medium | `ml/predict.py` | The SQL filtered to `status = 'OPERATING'`, so a ride that went **down/closed** an hour ago still got a forecast built from its last pre-closure wait. A stalled feed was also used up to 2 h old. | Fetch all statuses. `usable_waits()` keeps only rides whose newest row is OPERATING and < 30 min old. |
| 6 | Medium | web `ride-detail-client.tsx`, mobile `RideDetailScreen.tsx` | The stat cards ("Today's average", "Peak today", "Best window") were computed over the **chart range**, not today. A short range with < 2 samples hid the whole view, **including the range picker**. On mobile the range is persisted, so the user could get stuck there across launches. | Cards use `pacificDayHistory()` (today's Pacific-date samples). The range only drives the charts. Unit-tested, including the UTC-vs-Pacific midnight edge. |
| 7 | Low | `wait-times-api/handlers.go` | `window_hours` was unbounded on a public endpoint: `window_hours=200000` without `ride_id` dumps the whole table from a micro instance. | `clampWindowHours`: all-rides ≤ 7 days, one ride ≤ 365 days (`ml/live_data.py` still works). Unit-tested. |
| 8 | Low | `shared/repository/*_test.go` | The integration tests **panicked** inside testcontainers when Docker wasn't running, so `go test ./...` failed locally. | `testcontainers.SkipIfProviderIsNotHealthy(t)`. |

Verification: 98/98 Vitest, web + mobile `tsc` clean, `go vet` + `go test
./...` green. `predict.py`'s guard was exercised against the trained DL
bundle. The detail page was checked in the browser: with the 30 m range, the
cards stay day-wide and the charts follow the range.

---

## Part 2 — Known issues still open (not fixed here)

Ordered by impact.

1. **No "data is stale" state in the UI.** Fixes 1 and 2 remove the cache
   cause, but a collector outage would still present the last snapshot as
   live. Add a staleness rule in `buildRideList` (web + mobile): if
   `lastUpdated` is > ~20 min old, show "Data delayed · updated 3:42 PM"
   instead of an Open pill with a number.
2. **`/collect` and `/rollup` are publicly callable** (TODO(M2) in the
   handlers). Put them behind Cloud Run IAM (OIDC from the scheduler SA), as
   the ops plan already does for the predict job.
3. **`ride_prediction` has no `target_time` index or retention.** The
   all-rides query filters on `target_time`/`computed_at` with only a
   `ride_id` index, so it gets slower as the table grows (~4k rows/day once
   the job runs). Add `@@index([targetTime])`, or `([computedAt])` to match
   the new freshness filter. **Keep** the history: it's the live-accuracy log
   (Part 3, P-1).
4. **Client merge drops/replaces supplementary series.** In
   `mergeWaitTimesData`, the 4 h overview poll replaces `groupedMeasuredWaits`
   and `groupedPredictions` wholesale. The detail page's 24 h measured series
   would shrink to 4 h on the first poll. Not visible yet (the UI doesn't
   render measured series), but it will be. `groupedRidesHistory` also grows
   without bound on a long-lived tab: trim to 24 h on merge.
5. **Train/serve skew on `posted_now`.** Training uses the **mean** of
   readings in a 15-min slot (`build_grid`). Serving uses the **last raw**
   reading. Use the same aggregator on both sides (prefer "last in slot").
6. **"% confidence" in the forecast tooltip is invented.** It's a
   transformation of band width, not a probability. Show the P25–P75 band
   instead (Part 4).
7. **Mixed-run forecast curves.** `DISTINCT ON (target_time)` stitches points
   from different runs and horizons into one line, so it can zig-zag when
   runs disagree. Fixed properly by P-2 (one run writes the whole curve).
8. **Fixed park hours in the model** (`OPEN_HOUR=8`, `CLOSE_HOUR=23`).
   Disneyland often runs to midnight, and DCA closes early on ticketed-event
   nights (e.g. Oogie Boogie Bash). Rows after 23:00 are dropped and the
   time-of-day features are misaligned on non-standard days. See P-3.
9. **Web/mobile logic duplication** (`wait-format`, `ride-list`,
   `trend-calculator`, `filterHistory`) is already drifting. Every fix in this
   pass had to be made twice. Move to `packages/shared` (testing-plan Phase 5).
10. **No Python tests** (testing-plan Phase 3). Start with `usable_waits`,
    `intraday_rows` (no target leakage across days), and a train-vs-serve
    feature-parity test.
11. Nits: unused `count` param in `sparkPath` (the only lint warning); Go
    files are CRLF, so `gofmt -l` flags every file. Add `.gitattributes`
    `*.go text eol=lf`.

---

## Part 3 — Prediction roadmap

Principle (unchanged from the design doc): **every model change must beat
persistence, and now the upstream forecast, in walk-forward backtests before
it ships.** The production log of predictions vs. actuals is the final judge.

### P-0 Ship what exists (days) — highest value, nothing new to invent

1. **Retrain DL on the full ~23 weeks** (`train_dl.py --refresh`). Re-run the
   `train_dl_v0.py` walk-forward. Expect the 30/60 min horizons to firm up;
   at 8 weeks they were −13% / tie.
2. **Retrain DCA on CSV + live.** DCA has been collected live since May too.
   Concatenate the 2024–25 CSV with the 2026 live grid and add a
   `source`/`year` feature (or just year), since levels shift between
   seasons. The live data includes current-era rides and pricing.
3. **Deploy Stage 2 of `prediction-model-ops-plan.md`:** a Cloud Run Job and
   a 15-min Cloud Scheduler entry, under the existing scheduler SA (~$0.30/mo).
   Bake the artifacts into the image (option A) for now.
4. **Promotion gate in the training job:** exit non-zero if any horizon ≥ 60
   min stops beating persistence in the walk-forward, or if mean coverage
   falls outside [0.40, 0.60].
5. **Hide the 30-min point** in the UI (the model is a wash there; show the
   live number instead), per the README's own finding.

*Exit:* `groupedPredictions` populated in prod for all 17 rides during park
hours, and the gate checked in.

### P-1 Measure in production (1 week, in parallel with P-0)

- **Nightly accuracy job:** join `ride_prediction` (by `target_time`) to the
  actual posted wait in `ride_data_history`. Write MAE, coverage and pinball
  loss by ride × horizon × `model_version` to a small table. Plot it, or just
  log it to start. This turns the backtest's claims into live evidence and
  catches drift (new ride hype, refurbs, pricing changes).
- **Baseline (b), the upstream forecast.** `ride_data_history.forecast`
  already stores themeparks' forecast JSON on every row, so the design doc's
  second baseline can be evaluated from data we already hold. Add it to
  `backtest.py` and the nightly job. If it's competitive, it also becomes a
  **feature** (P-3).

### P-2 Fix the model's shape (1–2 weeks)

- **Predict the change, not the level.** Train on `target − posted_now`
  (or the log ratio) and add back at serve time. With a level target the GBM
  has to re-learn persistence, which is why the short horizons are a wash.
  A residual target is the standard fix and costs nothing.
- **Full-curve output from one run.** Train on every 15-min horizon from
  15 to 240. `horizon_min` is already a feature, and the extra rows are cheap
  at this size. Then have each predict run write the whole curve and serve
  only the latest `computed_at` per ride. That gives a smooth, internally
  consistent curve and removes the stitched-run zig-zag (Part 2 #7).
- **Calibrated intervals.** Coverage is 44–47% against a 50% target. Apply
  conformalized quantile regression (CQR) per horizon. Fit the offset on the
  most recent held-out weeks, and refit it nightly from the P-1 residuals.
  That fixes calibration without retraining.
- **One pooled model across both parks** (`park_id` feature) instead of two
  bundles. This is §9.5 partial pooling in its simplest form: low-data rides
  borrow time-of-day shape from the others. Compare against the two bundles
  in walk-forward before switching.
- Serve-side parity: same `posted_now` aggregator as training (Part 2 #5).

### P-3 Better features (2–4 weeks, each gated on walk-forward lift)

Ranked by expected signal per unit of effort:

| Feature | Source | Why |
|---|---|---|
| Actual park hours: `minutes_since_open`, `minutes_until_close` | `operating_hours` JSON already stored per ride in `ride_data_history`; themeparks `/entity/{park}/schedule` for future days | Replaces the fixed 8–23 window (Part 2 #8). Closing-time collapse is one of the strongest intraday patterns. |
| Ticketed-event / early-close flag | themeparks schedule (`TICKETED_EVENT` segments) | DCA party nights reshape the whole day |
| Minutes since the ride last reopened (post-DOWN) | our own status history | Post-breakdown surge, then predictable decay (design §9.4) |
| More recent dynamics: 15/30-min lags, 2 h rolling max | grid | Cheap. Sharpens short horizons. |
| Upstream forecast at target time | `forecast` column | Possibly strong if P-1 shows it's competitive |
| Seasonal overlay flag (Haunted Mansion Holiday, etc.) | ride name / date window | Overlay seasons run very differently (Mansion was 130 min tonight) |
| Weather (temp, precip) | Open-Meteo (free, has a historical archive) | Suppresses crowds and outdoor rides; deferred in Phase 0 |
| Days-to/from holiday, school calendars | `holidays` + a curated list | Smoother than binary flags |

Use **ablations** (README Stage 1.4) to keep only features with lift that
holds across folds. Optuna sweeps come after the feature set settles.

### P-4 New user-facing predictions (built on P-0 to P-2)

- **"Best time to ride in the next 4 h"**: the argmin of the P50 curve,
  shown only if it beats now by more than the P25–P75 width. Feeds the
  Part B push alerts in `location-suggestions-and-alerts-plan.md`.
- **Crowd index badge** ("Today: 8/10"): already computed in `predict.py`.
  Persist it per day and serve it.
- **"Busier/quieter than usual"**: the prototyped climatology (explainer §4),
  with its minimum-sample gate. It also replaces the misleading "Today's
  average" comparison in `trendText` with "Usual for 3 PM on a Saturday".
- **Day-ahead planner**: the crowd index plus a climatology curve for a
  future date. Horizon-free, so no live anchor is needed.

### P-5 GPS-era models (gated on crowdsourced volume, design §10)

These are unchanged from the design doc. They need measured journeys
flowing first:

1. Bias surface `posted − measured` by ride × time × crowd index
2. "Inflated right now" flag
3. "Dropping soon" from throughput velocity

The P-1 accuracy table is where these get evaluated too. Until then, label
the §4 signal "busier than usual", not "inflated".

---

## Part 4 — Product & platform roadmap

| Area | Item | Notes |
|---|---|---|
| Trust | Staleness state (Part 2 #1) | Prerequisite for push alerts: never alert off stale data |
| Forecast UI | Draw the P25–P75 band and anchor the line at "now = posted". Drop "% confidence" | Recharts `Area` under the `Line`; same on mobile |
| Detail page | "Usual for now" stat replaces "Today's average" | From the P-4 climatology |
| Security | IAM on `/collect` and `/rollup`; App Attest/Play Integrity on `/observations` | Both TODO(M2) |
| Data | Collector expansion (`data-collector-expansion-plan.md`) | Retrain is needed for new rides: `ride_id` is categorical, and unseen rides are skipped by `predict.py`'s bundle lists |
| DB | `ride_prediction` index; retention policy for `ride_data_history` (rollup older rows to 15-min grid?) | Keeps `db-f1-micro` viable |
| Code health | Shared package for web/mobile logic; Python tests; `.gitattributes` for Go | testing-plan Phases 3 and 5 |
| Ops | Alert if the collector's newest row is > 15 min old during park hours, or the predict job's newest `computed_at` > 30 min | Cheap Cloud Monitoring log-based alerts |

---

## Part 5 — Suggested order

1. **Now:** merge this pass. Then P-0 (retrain both bundles, deploy the
   predict job with its gate) and the staleness UI. Users see working
   forecasts for the first time.
2. **Next 2 weeks:** P-1 accuracy job plus baseline (b), and P-2 (residual
   target, full curve, CQR, pooled model). Each change goes through
   walk-forward first and then the live table.
3. **Next month:** P-3 features, starting with real park hours and
   post-DOWN recovery. Add the forecast band UI and the "usual" badge.
4. **Then:** P-4 surfaces (best-time-to-ride, crowd badge) feeding the alerts
   plan. P-5 waits on GPS volume.
