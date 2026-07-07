# React Native (Expo) Adoption Plan

Status: Plan
Owner: Kelton
Last updated: 2026-07-01
Companion to: `docs/crowdsourced-wait-times-design.md`, `docs/mobile-framework-evaluation.md`

---

## 1. Objective

Stand up the native mobile app — the single client for both **viewing** predictions and **sensing**
queue journeys — using React Native + Expo, with the sensing engine slotted in as native modules. The
Go backend and database evolve only by adding the ingest/rollup endpoints already specced in the
design doc. The existing Next.js web app is retained as a zero-install acquisition funnel.

This plan covers *how we get there*: repo structure, stack, architecture, workstreams, milestones, and
the first concrete steps. It does not re-derive the product design (see the companion docs).

---

## 2. Decisions and assumptions

| Decision | Choice | Rationale |
|---|---|---|
| Framework | React Native + **Expo** (development build / EAS) | Custom native modules without ejecting; see framework eval |
| Repo layout | **Monorepo — interim first, workspaces later** | Web deploys on Vercel (root-dir set in the dashboard, untestable locally); to avoid breaking it we keep web at root for now and add `apps/mobile` + `packages/shared` self-contained (mobile consumes shared via a `file:` dep, not root workspaces). Root npm workspaces are formalized when web moves to `apps/web`. |
| Background sensing | `@transistorsoft/react-native-background-geolocation` | The make-or-break dependency; best turnkey background/geofence/motion |
| Native engine code | Thin **Expo Modules API** modules (Swift + Kotlin) | Native only for DSP / vibration fingerprint / activity recognition |
| UI styling | **NativeWind** (Tailwind-like) | Closest to current Tailwind workflow |
| Charts | **Victory Native (XL / Skia)** | Recharts is web-only; this is the RN equivalent |
| Web app | Keep as-is, demote to funnel | Decided in design doc §1 |
| Backend | Unchanged except new `/observations` + `/rollup` | App calls Go `wait-times-api` directly |

Assumption: an Apple Developer account and Google Play Console account will be provisioned before the
first store build (Milestone M3).

---

## 3. Target repository structure

Convert the repo to npm workspaces. Move the current Next.js app into `apps/web`, add the Expo app
under `apps/mobile`, and extract shared TypeScript into `packages/shared`.

```
disneyland-line-predictor/
├── apps/
│   ├── web/                 # existing Next.js app (moved from root)
│   └── mobile/              # new Expo app
│       ├── app/             # screens (expo-router)
│       ├── src/
│       │   ├── ui/          # ported viewer UI (NativeWind)
│       │   ├── sensing/     # TS orchestration: state machine, fusion, upload
│       │   └── api/         # client for wait-times-api + /observations
│       └── modules/         # custom native modules (Expo Modules API)
│           ├── ride-motion/ # accel DSP, vibration fingerprint (Swift/Kotlin)
│           └── activity/    # OS activity-recognition glue
├── packages/
│   └── shared/             # TS types (from src/lib/types.ts), API client, pure logic
├── go-services/            # unchanged
├── prisma/                 # + new migrations (QueueObservation, MeasuredWaitRollup, RidePrediction)
└── terraform/              # + ingest/rollup wiring (later)
```

Note: moving `apps/web` updates Docker/CI paths (`Dockerfile`, `.github/workflows/*`). Doing this as a
discrete first step keeps the churn isolated. Alternative (lower disruption, less clean): leave web at
root and add only `apps/mobile` + `packages/shared` as workspaces — acceptable as an interim.

---

## 4. Architecture — layers inside the mobile app

```
  ┌─────────────────────────────────────────────────────────┐
  │ UI layer (React/TS, NativeWind, Victory Native)          │  viewing: predictions, charts, the inflated/drop badges
  ├─────────────────────────────────────────────────────────┤
  │ App-services layer (TS)                                   │  consent state, onboarding, API client, upload queue
  ├─────────────────────────────────────────────────────────┤
  │ Sensing orchestration (TS, event-driven)                 │  the state machine (§5.3 design doc), sensor fusion,
  │                                                          │  confidence scoring, journey assembly
  ├─────────────────────────────────────────────────────────┤
  │ transistorsoft background-geolocation (native, off-shelf)│  geofence wake-ups, significant-change, motion-activity,
  │                                                          │  keeps the app alive in background
  ├─────────────────────────────────────────────────────────┤
  │ Custom native modules (Swift/Kotlin)                     │  high-rate accel capture, FFT/autocorrelation,
  │   ride-motion · activity                                 │  ride-vehicle vibration fingerprint
  └─────────────────────────────────────────────────────────┘
```

Division of labor:

- **High-rate, continuous, background work → native modules.** Accelerometer sampling, FFT/vibration
  fingerprint, anything that must run while JS is suspended.
- **Event-driven orchestration → TS.** The state machine is event-driven (geofence enter, activity
  change, "boarding detected" callback), not high-rate, so it can live in shared TS — triggered by the
  background-geolocation library's callbacks, which fire even when the app is backgrounded. Keep the
  classifier *decision logic* pure TS so it's unit-testable and shareable.
- **Upload → TS app-services.** A durable queue posts finished journeys to `/observations`, retrying on
  reconnect (parks have spotty signal).

---

## 5. Workstreams

### A. Monorepo + Expo scaffold
- Introduce npm workspaces; move web to `apps/web`; fix Docker/CI paths.
- `create-expo-app` in `apps/mobile`; TypeScript; expo-router; Expo dev-build config.
- Add `@transistorsoft/react-native-background-geolocation` via its Expo config plugin.

### B. Shared package
- Extract `src/lib/types.ts` into `packages/shared` (web + mobile import the same types).
- Build a typed API client for `wait-times-api` (`/wait-times`) and the future `/observations`.

### C. App UI (the viewer)
- Port the wait-times viewer: ride list, live wait, history/forecast charts, filters.
- Rebuild Recharts views in Victory Native; restyle with NativeWind.
- Add the prediction surfaces from the design doc: predicted wait, "best time to ride," and the
  (later-populated) "inflated" / "drop soon" badges.

### D. Sensing engine
- Implement the state machine (IDLE → NEAR_QUEUE → IN_QUEUE → BOARDING → COMPLETED) in TS, driven by
  geofence + activity + cadence events.
- Native `ride-motion` module: high-rate accel, autocorrelation for stop-and-go periodicity, FFT-based
  ride-vehicle vibration fingerprint (iOS Accelerate/vDSP; Android equivalent).
- Native `activity` module: surface `CMMotionActivity` / Android Activity Recognition to TS.
- Geofence config: ship the v1 circles (queue-entry + boarding) for the ~3 launch rides as bundled
  config; register them with the background-geolocation library.
- Self-labeling: include the "I'm in line now" debug button to bootstrap labeled traces; wire the
  backward-labeling from a confirmed boarding event.
- Journey assembly + durable upload queue → `/observations`.

### E. Permissions & onboarding
- First-run consent flow: plain-language value exchange, then request location (When-In-Use →
  escalate to **Always**), motion, and notifications.
- Graceful degradation if Always is denied (foreground-only); make re-grant easy.
- This UX is the highest-leverage lever on the funnel (design doc §10) — treat it as a real feature,
  measure grant rates.

### F. Backend ingest (cross-ref design doc §7–8)
- Prisma migration: `QueueObservation`, `MeasuredWaitRollup`, `RidePrediction`.
- `POST /observations` handler on `live-data-collector-service` (attestation, rate-limit, plausibility).
- `/rollup` scheduled handler + Cloud Scheduler job.
- App attestation: Play Integrity + App Attest tokens verified server-side.

### G. Build & release
- **EAS Build** for iOS + Android dev/preview/production profiles.
- **EAS Submit** to TestFlight + Play internal testing.
- App Store / Play data-safety + location-justification disclosures (lean on data-minimization: no
  coordinates uploaded — design doc §6).
- CI: add a GitHub Actions workflow for typecheck/lint/test on `apps/mobile` and EAS preview builds on PR.

### H. Testing & field validation
- Unit-test the pure TS classifier/state machine with recorded sensor traces (fixtures).
- Native module tests on device; simulator GPS route playback for geofence transitions.
- Field test in-park: ride the ~3 launch rides, confirm journeys captured, compare measured waits to
  the posted-curve shape (the free validation from design doc §9.6).
- Battery profiling across a full park-day session.

---

## 6. Milestones (mapped to design-doc phases)

| Milestone | Outcome | Maps to | Exit criteria |
|---|---|---|---|
| **M0 — Foundation** | Monorepo + Expo dev build runs on device; shared types; API client | (infra) | App boots on iOS+Android, fetches live wait times from Go API |
| **M1 — Viewer parity** | Mobile viewer matches web (list, charts, filters) | Phase 0 client | Feature parity with `apps/web` viewer; internal TestFlight/Play build |
| **M2 — Sensing MVP** | Background geofence + state machine + native modules; journeys uploaded for ~3 outdoor rides | Phase 1 | Real journeys land in `QueueObservation`; measured waits correlate with posted-curve shape |
| **M3 — Store launch + bias** | Public store release; "actual vs posted" + inflated flag from rollups | Phase 2 | Live in both stores; top rides clear sample-density gate; abuse resistance on |
| **M4 — Drop-soon + scale** | Throughput/drop predictor; indoor rides; full coverage | Phase 3–4 | Demonstrated lead-time over posted sign; geofences in DB; funnel/battery KPIs in range |

Phase 0's *model* work (training the GBM on the CSVs) runs in parallel on the backend and is not gated
by the app; M1 just renders its output.

---

## 7. First steps (Sprint 1 — the foundation)

Status as of 2026-06-30 (interim monorepo — web untouched):

- [x] Create `packages/shared` with the `wait-times-api` types + typed `WaitTimesClient` (and a
      forward-looking `/observations` submit + `QueueObservationPayload`). Typechecks clean.
- [x] Scaffold `apps/mobile` (Expo SDK 57, RN 0.86, React 19, TypeScript). Deps installed; consumes
      `@line-magic/shared` via a `file:` dep (symlinked); `metro.config.js` watches the monorepo root.
      `tsc --noEmit` passes.
- [x] Render a live-wait-times list in `apps/mobile` (`App.tsx`) from the Go API via the shared client
      (loading/error/empty states, pull-to-refresh). API base URL via `EXPO_PUBLIC_WAIT_TIMES_API_URL`.
- [x] Web app + Vercel deploy left completely untouched (no tracked files changed).
- [ ] **On you (needs a device):** `cd apps/mobile && npm install`, set `.env`, `npm run start`, and
      confirm the list renders on a physical device / simulator. (Not verifiable in this environment.)
- [ ] Add the transistorsoft library via its Expo config plugin; verify a dev build compiles (de-risks
      the core dependency) — deferred to the start of Milestone M2.
- [ ] `expo-router` — deferred until we add a second screen (single `App.tsx` for now).

Deferred to the dedicated "web move" step (when you can update the Vercel root directory and validate
the deploy): move Next.js → `apps/web`, formalize root npm workspaces, update `Dockerfile` + CI paths.

Sprint 1 deliberately front-loaded the two biggest risks: the monorepo churn (contained via the
interim layout) and the native background-geolocation dependency compiling in an Expo dev build (next).

## Sprint 2 (Milestone M2) — status

Backend ingest (built + tested here; not yet deployed/applied):

- [x] Prisma models `QueueObservation`, `MeasuredWaitRollup`, `RidePrediction` + migration
      `prisma/migrations/20260701000000_add_crowdsourced_sensing`.
- [x] `POST /observations` on `live-data-collector-service`: plausibility validation, tracked-ride
      check (`shared.IsRideFiltered`), server-side wait computation, insert via
      `QueueObservationRepository`. Unit-tested; `go build` / `go vet` / `go test` green.
- [x] `POST /rollup` on `live-data-collector-service`: aggregates recent STANDBY journeys into
      `measured_wait_rollup` buckets. Pure aggregation in `models.BuildRollups`/`ComputeRollup`
      (confidence gate → MAD-based outlier rejection → min-sample gate → P25/P50/P75 in minutes,
      never a mean); thin `MeasuredWaitRollupRepository` (windowed read + idempotent upsert) and
      `RollupService`. Overridable bucket/lookback/gates via the request body; empty body = defaults
      (30-min bucket, 6h lookback, ≥8 samples, ≥0.5 confidence, MAD z 3.5). Unit-tested (pure logic +
      service with a fake store, no DB); `go build` / `go vet` / `go test ./...` green.
- [ ] **On you (deploy/apply):** run the migration (`prisma migrate deploy` or the prisma-migrate
      workflow) and redeploy `live-data-collector-service` so `/observations` + `/rollup` are live;
      add a **Cloud Scheduler** job hitting `POST /rollup` (~every 15–30 min), same pattern as
      `/collect`.
- [x] Per-device rate limiting on `/observations` (design doc §7.3): DB-backed caps (8/hour,
      30/day per device hash — generous vs. the ~7 boardings/hour physical max) checked with one
      indexed query (`CountRecentByDevice`, new `(device_hash, created_at)` index + migration
      `20260707000000_add_observation_device_rate_index`). Breaches return **429 + Retry-After**,
      which the app's upload queue already treats as transient-with-backoff, so a legitimate
      offline burst lands across windows while floods are rejected. Pure `CheckObservationRate`
      unit-tested; exact across Cloud Run instances (DB-backed, not in-memory).
- [ ] Attestation verification (Play Integrity / App Attest) — `TODO` in the observations handler;
      needs the store accounts. `/rollup` likewise needs scheduler-only access (Cloud Run IAM /
      OIDC) — `TODO` in the handler.
- [x] Serving: `wait-times-api` `/wait-times` now joins `measured_wait_rollup` onto the response —
      additive `groupedMeasuredWaits` series (parallel to `groupedRidesHistory`) + a `measuredWait`
      (latest bucket P50) on each live entry. Rollup reads share the history repo's pool (no second
      Cloud SQL pool); the fetch is **supplementary** — if the table is missing/empty (pre-migration)
      the endpoint logs and still serves posted data. Shared TS types updated (optional fields).
      `go build`/`vet`/`test ./...` green; `packages/shared` typechecks. **Note:** measured numbers
      only appear once the migration is applied, `/rollup` has run, and this API is redeployed.
- [x] Mobile viewer UI migration (full parity with `src/app`): ported the web "Line Magic" design
      into `apps/mobile` as a two-screen app matching the web routes.
      - **Chrome**: sky-gradient background, sticky `Header` (star brand + Home/Wait Times nav pills),
        `Footer` (verbatim fictional-park disclaimer). Serif headings via a system-serif stack.
      - **Home** (`HomeScreen`, mirrors `HomeClient`): hero ("Less waiting, / more wonder."),
        gold-gradient CTA, "Shortest waits right now" top-3 card, three feature cards, summary strip.
      - **Wait Times** (`WaitTimesScreen`, mirrors `WaitTimesGrid`): "Tonight at the Park", search,
        Shortest/Longest/By-park/A–Z sort, park filter chips with counts, and the card list.
      - **`RideCard`**: park-hue stripe + pill, favorite heart, serif name, threshold-colored posted
        wait, status pill, **SVG sparkline**, trend row ("X% quieter/busier"), plus the crowdsourced
        `measuredWait` "matches posted / ~Xm shorter / ~Xm longer" chip when present.
      - Ported `ride-list.ts` / `parks.ts` / `wait-format.ts` (+ `sparkPath`, `trendInfo`,
        `shortestPicks`); SVG icons (`icons.tsx`) via **react-native-svg**, gradients via
        **expo-linear-gradient** (both added with `expo install`).
      - **Ride detail screen** (`RideDetailScreen`, mirrors `RideDetailClient` /
        `/wait-times/[rideId]`): back link, park pill + serif title + status pill, Save button,
        four stat cards (Right now / Today's average / Peak today / Best window with Pacific
        times), 30M–Full-Day range filter, "Wait time through the day" **bar chart** (threshold
        colors, closure gaps, legend), "How the line is moving" **trend area chart** (gold
        gradient, dashed zero line, ±deltas), conditional "Predicted wait ahead" forecast panel
        (renders once the API supplies `forecast`, same as web), and the not-found/unavailable
        shells. Charts hand-rolled on **react-native-svg** (`charts.tsx`) — no charting dep.
        Detail fetches with `ride_id` for the full 24h history; ported `utils.ts`
        (Pacific-time formatting), `trend-calculator.ts`, `rideStats`, and the time-filter logic.
        Home picks + "Peek at a ride" (busiest) + grid cards all navigate to detail.
      - `tsc --noEmit` clean; **verified in the Expo web preview** at phone + desktop widths — all
        three screens, nav/back, sort/filter, range filter recompute (4H ↔ Full Day), favorite
        toggle, and both charts on live data (flat + busy rides); no console errors.
      - **Dark mode**: light + dark palettes (`theme.ts`) ported from the web `:root` / `.dark`
        themes, a `ThemeProvider`/`useTheme` context, and the Moon/Sun toggle in the header —
        defaults to night to match the web. Every screen's styles are `makeStyles(theme)` factories;
        the color-returning `wait-format` helpers (`waitColor`/`statusMeta`/`trendInfo`/`measuredMeta`)
        and the SVG charts take the active theme, so status greens/ambers, sky gradient, and chart
        bars/axes all adapt. Verified via computed styles (screenshots were wedged this session):
        toggling flips hero ink #f7f0e1↔#222c47, gold, sky gradient, card backgrounds, and the
        dark-palette status green (#63d6a6) across Home / Grid / Detail; charts render 40 bars + 16
        axis labels in dark. Also hardened `useChartLayout` to seed an estimated width so charts
        paint on first render instead of waiting on `onLayout`.
      - **Night starfield** (`Starfield.tsx`, mirrors the web `SkyBackground`): 54 seeded twinkling
        stars + 12 gold fireflies behind the content, rendered only in dark mode. Verified both
        visually and via computed styles — 54 stars in dark, 0 in light.
      - Deferred (noted, not blocking): a real webfont (Cormorant) + gradient hero text, favorites +
        theme-choice persistence (currently in-memory; needs AsyncStorage), and chart
        press-to-inspect tooltips (web has hover tooltips).
- [x] Web viewer: ride cards now show the crowd-measured "Actual Xm · matches posted / ~Xm
      shorter / ~Xm longer" row (same logic as mobile, CSS-var colors). Types are optional/additive
      (`measuredWait`, `MeasuredWaitEntry`, `groupedMeasuredWaits`), so the UI degrades gracefully
      against the not-yet-redeployed API — verified against the local dev server: live data renders
      with zero chips, mock data renders all three states. Detail-page measured overlay (chart band
      from `groupedMeasuredWaits`) deferred until real rollup data exists to design against.
- [ ] Mobile detail screen / charts: measured-vs-posted history chart (`groupedMeasuredWaits`) once
      `expo-router` + a charting lib land.

Phase 0 prediction model (parallel backend track, design doc §9/§12):

- [x] **Training pipeline** (`ml/` — Python/LightGBM, venv-local, artifacts gitignored): two-stage
      per §9.2 — (1) daily crowd-index GBM (park-wide daily median posted wait regressed on
      calendar features: day-of-week, cyclical day-of-year, CA holiday flags, school-break windows;
      percentile-ranked to a stable 0–10 index; `attendance.csv` correctly *not* used — no Disney
      parks in it), (2) three intraday **quantile** GBMs (P25/P50/P75) predicting posted wait at
      `t0 + horizon` (30/60/120/240 min) from posted-now, 60-min trend, time-of-day (cyclical),
      ride id, calendar flags, and the crowd index. Trained on `ride-data/disney_wait_times.csv`
      (DCA, Jul 2024–Jun 2025 → ~120k grid slots, 6 filtered rides).
      **Backtest (temporal split, last 10 weeks held out): beats posted-as-prediction at every
      horizon — MAE improvement 7.1% @30m, 19.5% @60m, 29.0% @120m, 35.8% @240m; P25–P75 coverage
      47.5–49.8% (calibrated ≈50%).** That satisfies the §12 Phase 0 exit criterion vs. baseline
      (a); baseline (b) (upstream forecast) isn't in the CSV and needs live `forecast` history to
      compare. Report + feature importances in `ml/artifacts/backtest_report.json`.
- [x] **Batch prediction job** (`ml/predict.py`): reads last 2h of `ride_data_history` (DCA rides,
      OPERATING only), computes features + today's crowd index, upserts P50/P25/P75 into
      `ride_prediction` (idempotent on the PK; `inflated_flag`/`drop_soon_score` are Phase 2/3 —
      written as false/0). Park-hours guard; DCA-only until Disneyland's live history is deep
      enough to train. Artifact-loading + inference smoke-tested; DB path needs `DATABASE_URL`.
- [ ] Schedule the job (Cloud Run Job vs. Vertex AI still the open decision in §9 below; a
      Cloud Run Job on a ~15-min Cloud Scheduler is the cheap default) and rebuild artifacts
      wherever it runs (`ml/train.py`, one command).
- [ ] Serve predictions: `wait-times-api` joins `ride_prediction` onto `/wait-times` (same
      supplementary pattern as rollups); web + mobile "predicted wait ahead" panels read it.

Mobile sensing:

- [x] **Sensing core in pure TS** (`packages/shared/src/sensing/` — buildable/testable without the
      native layer, per the architecture's "keep the decision logic pure TS" rule):
      - `state-machine.ts`: the §5.3 FSM as a pure reducer (`reduceSensing`) — IDLE → NEAR_QUEUE
        (geofence enter, tier 2) → IN_QUEUE (stop-and-go confirmed, tier 3; `queueEnteredAt`) →
        BOARDING (vibration candidate; `boardedAt`) → emit → IDLE (tier 1). Handles abandon paths
        (geofence exit = `left_geofence`, 4h dwell cap, sub-minute noise), vibration
        rejection/confirm-timeout reverts, NEAR_QUEUE re-anchoring, bounded NEAR_QUEUE window
        (§5.5), out-of-phase sensor stragglers as no-ops, and geofence exit during BOARDING
        (vibration — not location — terminates the journey, §5.1). Includes v1 `fuseConfidence`
        (base 0.2 + 0.35·periodicity + 0.45·vibration) and conservative duration-based
        `classifyEntryMethod` LL tagging (§5.7). Timeouts via injected TICK events — fully
        deterministic. Plus a thin stateful `QueueSensingMachine` wrapper.
      - `upload-queue.ts`: durable `JourneyUploadQueue` — injected KV storage (AsyncStorage later,
        in-memory in tests) + injected submit; passive (glue calls `flush()` on reconnect);
        per-item exponential backoff, max-attempts/max-age drops, immediate drop on permanent 4xx,
        dedup by (rideId, queueEnteredAt); `journeyToPayload` (server recomputes the wait).
      - **34 vitest tests** (fixture-trace replays + queue behaviors) green; `packages/shared` +
        mobile typechecks clean.
- [ ] Native glue (needs your EAS + Apple/Google accounts + transistorsoft license): EAS
      development-build config; add `@transistorsoft/react-native-background-geolocation` config
      plugin; verify a dev build compiles (the core de-risk). Then adapters that translate
      geofence/motion callbacks + accel DSP into the sensing events, geofence configs for the ~3
      launch rides, AsyncStorage queue glue, device-hash generation, and the "I'm in line now"
      self-label debug button.

---

## 8. Risks specific to RN adoption

| Risk | Mitigation |
|---|---|
| transistorsoft license + Expo config-plugin friction | Verify the compile in Sprint 1; budget the commercial license; it's the core dep |
| Monorepo/CI churn breaks web deploy | Do the move as an isolated first step; confirm web build+deploy before proceeding |
| Custom native modules slow the team (Swift/Kotlin) | Keep native surface minimal (DSP + activity only); orchestrate in TS; one native dev or focused ramp-up |
| Expo SDK / React 19 / new-architecture compatibility | Pin a current Expo SDK known-good with the deps; validate in M0 |
| Background reliability varies by OS version / OEM (Android) | Lean on transistorsoft's tested handling; field-test across a few devices early |
| Store review (location justification) | Data-minimization story (no coordinates uploaded) + clear consent copy; prepare disclosures up front |

---

## 9. Open decisions

- Monorepo now (move web to `apps/web`) vs. interim (web stays at root, add only `apps/mobile` +
  `packages/shared`). Recommended: full move, done first.
- Package manager: stay on npm workspaces (assumed) vs. switch to pnpm/turborepo for better monorepo
  ergonomics.
- Expo Router vs. React Navigation (Router recommended for file-based parity with Next.js mental model).
- Where the Phase-0 prediction model trains long-term (Cloud Run Job vs. Vertex AI) — unchanged from
  design-doc open questions.
