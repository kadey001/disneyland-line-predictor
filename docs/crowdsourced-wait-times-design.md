# Crowdsourced Wait-Time Sensing & Prediction — Design and Implementation Plan

Status: Draft / proposal
Owner: Kelton
Last updated: 2026-07-01

---

## 1. Summary

Today the app shows guests the **posted** standby wait (sourced from themeparks.wiki) and that
source's own **forecast**. Every other guest in the park sees the same posted number on the sign.
This document proposes adding a third, proprietary signal — **measured actual wait time**, sensed
from the phones of consenting app users via a fusion of GPS geofencing and on-device
motion-pattern classification — and using it to:

1. **Detect when a posted wait is artificially inflated** ("the sign says 60, it's really ~40").
2. **Predict when a wait will drop soon** using queue-throughput velocity as a leading indicator.
3. **Improve baseline forecasting** with a calendar/crowd-index model trained on data we already have.

The result is a defensible edge for our users: information no one reading the posted sign can get.

The guiding principle throughout: **the dense, always-on posted feed delivers in real time; the
sparse, high-quality GPS signal calibrates it.** We never need GPS to be dense everywhere — we need
it dense enough, pooled over time, to learn a slowly-changing correction that we then apply to the
posted feed live.

### Goals

- Measure real standby waits from opted-in users with high precision (low volume is acceptable).
- Learn and serve a posted→actual bias correction and an "artificially high" anomaly flag.
- Produce short-horizon ("lower soon") and seasonal (trip-planning) predictions.
- Deploy on the existing GCP stack with minimal incremental cost; keep ML inference offline/batch.
- Protect user privacy: detection on-device, no raw location leaves the phone, explicit consent.

### Non-goals (initially)

- Real-time per-bucket measured waits for every ride (requires penetration we won't have at launch).
- Indoor turn-by-turn positioning. We use indoor *motion*, not indoor *position*.
- Replacing the posted feed. The posted feed remains the always-on backbone.

### Platform decision (resolved)

The product is a **native mobile app**, distributed via the App Store and Google Play. This is a
hard requirement, not a preference: the passive sensing premise — detecting queue behavior while the
phone is pocketed with the screen locked — depends on background location, geofence wake-ups, raw
motion access, and OS activity recognition, **none of which the web platform provides** on iOS or
Android. A web app / PWA could only offer a degraded "active check-in" mode (app open, screen awake)
that defeats the entire passive-crowdsourcing model.

Consequences for this design:

- **One app does both viewing and sensing.** There is no separate "web for viewing, native for
  sensing" split. Every user of the app is therefore a candidate data contributor (opt-in, §6), which
  maximizes capture — the stated goal.
- **Mobile-only is assumed.** Effectively all usage is on a mobile device, so we do not maintain a
  separate desktop experience. The existing Next.js web app is demoted to an optional, zero-install
  acquisition funnel (SEO / "what's the wait right now" landing) that converts to native installs; it
  is not the product.
- **Recommended bridge: React Native (Expo).** See `docs/mobile-framework-evaluation.md` for the full
  Capacitor vs React Native vs full-native breakdown. Capacitor's WebView can't run the DSP-heavy
  sensing engine and reusing the Next.js UI as-is requires a static-export refactor that loses server
  components/API routes anyway, so the headline "reuse the frontend" advantage doesn't survive contact
  with our code. RN (with `@transistorsoft/react-native-background-geolocation` as the sensing backbone
  and thin custom native modules for the DSP-heavy classification) has the best turnkey background-
  sensing story and keeps the app to one React/TypeScript codebase plus the untouched Go backend. This
  is also what's actually been built (`apps/mobile`, Expo/RN). Full native (Swift/Kotlin) remains an
  option if maximizing the accuracy/battery ceiling becomes the overriding priority.

---

## 2. Background — the system today

| Component | Tech | Role |
|---|---|---|
| `live-data-collector-service` | Go on Cloud Run (scale 0→1) | Cloud Scheduler POSTs `/collect`; pulls themeparks.wiki, writes snapshots |
| `wait-times-api` | Go on Cloud Run (scale 0→2), public | Serves `/wait-times` to the web app |
| Database | Cloud SQL Postgres 15, `db-f1-micro` (~$8–10/mo) | Single `ride_data_history` table |
| Web app | Next.js 15 / React 19 / Prisma 6 / Recharts | Reads `wait-times-api` |
| Infra | Terraform, Artifact Registry, Cloud Build, GitHub Actions, Secret Manager | CI/CD + provisioning |

The one storage table is `ride_data_history` (`prisma/schema.prisma`): a per-ride time series of
`standbyWaitTime` (posted) plus a `forecast` JSON blob (upstream's prediction), with a 5-minute
dedup throttle on unchanged state (`ride_data_history_repository.go:124`). Rides are UUID strings in
`FilteredAttractions` (`go-services/shared/filtered_rides.go`). **There is no geospatial data or
on-device sensing anywhere yet** — but note this section otherwise undersells current state: the
`QueueObservation` / `MeasuredWaitRollup` / `RidePrediction` tables (§8) already exist in
`prisma/schema.prisma`, and `live-data-collector-service` already exposes working `/observations` and
`/rollup` handlers (`go-services/live-data-collector-service/main.go`) with backing repositories under
`go-services/shared/repository`. The web app's frontend types/UI for rendering a measured wait next to
the posted number also already exist (`src/lib/types.ts`, `src/components/ride-card.tsx`) — but they're
additive and inert against the live API today, built ahead of the data being available. What's still
genuinely unbuilt: nothing writes to `RidePrediction` yet (no Go model/repository for it),
`wait-times-api` doesn't yet actually join rollup data into its served response (so the frontend's
measured-wait UI renders nothing live), and the mobile app (`apps/mobile`) is **viewer-only** — it
fetches and renders wait times but has no sensing, geofencing, or on-device detection (see
`apps/mobile/README.md`: "No sensing yet (that's Milestone M2)"). So Phase 1's *ingest plumbing* (§12)
and *display scaffolding* are further along than the plan implies; the on-device detection engine
(§5) and the API-side join that would actually populate it — the hard, novel parts — have not started.

Assets we already have that this plan leans on — verified, and narrower than they first look:

- `ride-data/disney_wait_times.csv` — ~653k posted-wait observations, but it's **Disney California
  Adventure only** (not Disneyland Park), spanning **July 2024 – June 2025** (one year, 43 rides).
  Useful for the DCA half of Problem C (§3) and for validating modeling methodology; the Disneyland
  Park side has no comparable historical CSV and would have to build up from our own
  `ride_data_history` collection, which has far less than a year of runway so far.
- `ride-data/attendance.csv` — **not Disney data**. It covers only PortAventura World (Spain) and
  Tivoli Gardens (Copenhagen), 2018 through July 2022. It cannot seed a Disneyland/DCA crowd calendar
  and should not be treated as one (see §9.2's revised sourcing).

---

## 3. The three prediction problems

These are distinct problems with different data needs. Conflating them is the main design trap.

| Problem | Type | Inputs | User-facing output |
|---|---|---|---|
| **A. Posted is artificially high** | Nowcast / anomaly | posted feed + measured actual | "Sign says 60 — really ~40" badge |
| **B. Wait will drop soon** | Short-horizon forecast (30–90 min) | trend + throughput velocity + event calendar | "Down ~25 min by 8:30" |
| **C. Wait at an arbitrary future time** | Seasonal baseline | calendar / crowd index / attendance history | trip planning, "best time to ride" |

Problem **C**'s time-of-day/day-of-week component is buildable today from the CSVs with zero GPS; the
*seasonal* component is weaker than "buildable" implies — see the corrected asset description in §2
and sourcing in §9.2. Problem **A** is where GPS provides unique value. Problem **B** is the most
valuable but needs the most data (live throughput density).

---

## 4. Signals and data sources

| Signal | Source | Density | Latency | Role |
|---|---|---|---|---|
| Posted standby | themeparks.wiki (existing) | High (per ride, per few min) | Lags reality 5–15 min | Always-on backbone |
| Upstream forecast | themeparks.wiki (existing) | High | — | Comparison / ensemble input |
| **Measured actual wait** | App users (new) | Low–medium, grows | Per completed journey | Ground truth for bias + drop detection |
| **Queue throughput velocity** | App users (new) | Low–medium | Near real-time | Leading indicator for "drop soon" |
| Calendar / crowd index | Derived from own posted-wait aggregates (see §9.2) | — | — | Seasonal baseline |
| Weather | External API (future) | Hourly | — | Crowd & outdoor-ride modifier |
| Park schedule / events | Config + scrape | — | — | Parade/fireworks/close dips |

---

## 5. On-device detection — the heart of the system

### 5.1 Why fuse GPS + motion

GPS alone says "near Space Mountain." Motion alone says "behaving like someone in a line" but can't
say which line. Together: "demonstrably waited in *this* queue and boarded at *this* timestamp."
Each sensor covers the other's blind spot.

| Phase of a queue journey | Best signal | Rationale |
|---|---|---|
| Which ride | GPS geofence | only GPS knows location |
| In line vs wandering (outdoors) | GPS **path geometry** | large path length relative to tiny net displacement over the dwell window is the robust signal; carriage-invariant. Individual switchback zigzags are *not* reliably resolvable — consumer GPS error (5–15 m in the multipath-heavy built environment around most queues) is comparable to or larger than the 2–5 m switchback spacing, so treat the path-length/displacement ratio and in-polygon dwell as primary, not the zigzag shape itself |
| In line (indoors, GPS dead) | accelerometer cadence | stop-and-go shuffle survives loss of GPS |
| Boarded (the journey terminator) | **ride-vehicle vibration** | sustained high-frequency vibration + g-forces, gated by ride-queue geofence context; distinct from walking gait, but not unconditionally unmistakable on its own — see the added false-positive sources in §5.7 (trams, the railroad, Autopia, strollers on rough pavement) |

The boarding detector is the key unlock: ride buildings are usually indoors where GPS dies, so we
cannot timestamp the end of a wait by position. A ride vehicle's accelerometer fingerprint is
distinct from a walking gait, so **vibration — not GPS — marks "boarded," anywhere** — provided it's
gated by geofence context to rule out other vehicle-like vibration sources in the park (§5.7).

### 5.2 The queue motion signature

A queue is a periodic **advance-then-hold** cycle:

- short forward displacement (1–5 m, a few steps),
- stationary hold (~15–120 s),
- repeated for many cycles,
- very low net velocity (~0.1–0.4 m/s) but clearly nonzero progress.

The discriminating feature is **periodicity**: autocorrelation of the speed signal shows a
characteristic 30–120 s period. Wandering is continuous (~1.2–1.4 m/s) with browse pauses;
show-watching is a long flat stationary block with no periodic advances.

### 5.3 The on-device state machine

Build a hand-written finite state machine first; add ML only for ambiguous transitions later.

```
        ┌─────────┐  geofence-enter (ride queue polygon)
        │  IDLE   │ ───────────────────────────────────────►┌────────────┐
        └─────────┘                                          │ NEAR_QUEUE │
            ▲                                                 └────────────┘
            │ left geofence, no board                              │
            │ (ABANDONED)                                          │ stop-and-go periodicity
            │                                                      │ confirmed inside polygon
            │                                                      ▼
        ┌──────────┐   ride-vehicle vibration         ┌──────────────────┐
        │COMPLETED │ ◄──────────────────────────────  │     IN_QUEUE     │
        │ (emit)   │      (BOARDING transition)        │ (track dwell)    │
        └──────────┘                                   └──────────────────┘
```

States and the feature each transition keys on:

| State | Always-on inputs | Exit transition | Keyed on |
|---|---|---|---|
| `IDLE` | OS activity API, geofence region monitoring | → `NEAR_QUEUE` | geofence enter for a known queue polygon |
| `NEAR_QUEUE` | + escalated GPS + accel sampling | → `IN_QUEUE` / → `IDLE` | stop-and-go periodicity confirmed / left without it |
| `IN_QUEUE` | accel cadence, GPS path, barometer | → `BOARDING` / → `ABANDONED` | vibration fingerprint / left geofence early (LL/bail) |
| `BOARDING` | accel burst capture | → `COMPLETED` | sustained ride-vehicle motion confirmed |
| `COMPLETED` | — | emit journey, → `IDLE` | — |

`queueEnteredAt` = timestamp of `NEAR_QUEUE`→`IN_QUEUE` (refined by path analysis);
`boardedAt` = timestamp of `IN_QUEUE`→`BOARDING`. Measured wait = the difference.

### 5.4 Self-labeling — the system trains itself

We do not hand-label thousands of traces. The high-confidence boarding detector labels its own data:

1. Detect the ride-vehicle vibration fingerprint (very high confidence — physically distinctive).
2. Walk **backward** through the buffered motion + GPS from board time to geofence entry.
3. Label that span "queue." It becomes a weakly-labeled training example for the queue classifier.

Bootstrap with ~50–150 manually-labeled journeys (testers riding with an "I'm in line now" button),
then let real users' boarding events self-label at scale. The classifier improves as more people ride.

### 5.5 Battery — tiered sensing

Continuous high-rate GPS would be unacceptable. Tier the sensors so the expensive ones only run
inside a known queue for a bounded window:

| Tier | Always/triggered | Sensors | Battery |
|---|---|---|---|
| 1 | Always on | OS activity recognition (`CMMotionActivity` / Android Activity Recognition), geofence region monitoring | Near-zero (motion coprocessor) |
| 2 | On geofence-enter | High-rate GPS + accelerometer | Moderate, bounded window |
| 3 | On stop-and-go detected | Accelerometer burst capture for boarding fingerprint | Short burst |

### 5.6 Carriage-mode robustness

Accelerometer signatures differ by phone carriage (pocket / hand / bag / stroller). Mitigations:

- Prefer **GPS path geometry** outdoors — it is carriage-invariant.
- Detect carriage mode and select per-mode classifier thresholds.
- Bias the training set toward carriage diversity (this matters more than raw sample count — see §10).

### 5.7 Confounders and how they're rejected

| Confounder | Why it looks like a queue | Discriminator |
|---|---|---|
| Merchandise / food / restroom line | also stop-and-go | not inside a ride queue polygon; no terminal vibration; few cycles |
| Lightning Lane / single rider | short queue near the ride | primarily **duration** — LL/single-rider journeys are short; entry geofence is a secondary signal only, since LL and standby entrances are often within GPS error of each other and can be hard to separate on location alone → tagged `entryMethod`, excluded from standby medians |
| Watching a show / parade | stationary | no periodic advance; no boarding |
| Dense-crowd walking | slow | continuous, not advance-then-hold; no stationary holds |
| Parking tram / monorail / railroad / Autopia / stroller on rough pavement | sustained vehicle-like vibration, same as boarding | not inside a ride-queue boarding geofence; wrong duration/speed profile for the specific ride's vehicle fingerprint — this is why boarding detection must be geofence-gated, not vibration-only (§5.1) |

### 5.8 OS-level platform constraints

Real limits on iOS/Android background sensing that the design must account for, not just the abstract
tiering in §5.5:

- **iOS caps an app at 20 simultaneously monitored geofence regions.** Today's filtered-ride list is
  ~17 rides across both parks (`FilteredAttractions`); at 2 circles/ride (queue-enter + boarding, §8)
  that's already ~34 regions — over the cap before Phase 4's "full park coverage" is even in scope. Fix:
  dynamically re-register the nearest N regions on significant-location-change / region-exit rather
  than statically registering every ride's geofences at launch.
- **Background accelerometer sampling on iOS effectively requires the app to be kept alive**, which in
  practice means an active background-location session (raw motion access without an anchoring
  location session gets suspended by the OS). This matters most exactly where indoor detection depends
  on it — indoor queues are where GPS is dead and motion cadence is the only signal, so the state
  machine's Tier 2/3 escalation (§5.5) needs to hold a location session open through `IN_QUEUE` even
  though GPS fixes themselves are unusable indoors, purely to keep the process alive for the
  accelerometer.
- **Android requires a foreground service (persistent notification) for sustained background sensing**
  on API 29+ (Android 10+). This is a real UX cost — a visible "Line Magic is tracking your queue"
  notification for the duration of `NEAR_QUEUE`/`IN_QUEUE` — that should be designed intentionally
  (framed as transparency/trust-building) rather than treated as a background implementation detail,
  since it directly affects the opt-in and retention funnel (§10, §14).
- **App Store review (Guideline 2.5.4, background location):** Apple requires background location to
  power a user-visible feature. The value exchange here ("your background timing improves everyone's
  predictions, including yours") is a defensible argument, but it should be prepared explicitly for
  review rather than assumed to pass — pair it with a clear in-app explanation of what runs in the
  background and why, surfaced at the consent screen (§6).

---

## 6. Privacy, consent, and platform compliance

This is collecting fine-grained behavior on identifiable people in one place. Treat it as a
first-class design constraint, not an afterthought.

- **Detection runs on-device.** Raw GPS tracks and raw accelerometer streams never leave the phone.
- **Thick client uploads only a finished journey** (see §7.2): ride id, two timestamps, confidence,
  entry method, a rotating salted device hash, app version. No coordinates. This is data minimization
  and it makes App Store / Play review dramatically easier — but be precise about what it does and
  doesn't achieve: a (rideId, queueEnteredAt, boardedAt) tuple is still location data — it places a
  device at a specific ride at a specific time, even without lat/lng. "No coordinates" reduces
  precision and blast radius (no trajectory, no cross-ride tracking), it doesn't make the payload
  non-locational. Retention limits and the minimum-sample-count gate on rollups (below) are what
  actually bound exposure, not the absence of coordinates alone.
- **Explicit, revocable opt-in** with a plain-language explanation of what's collected and why.
  Background-location permission is requested with clear justification and the feature degrades
  gracefully to foreground-only if denied.
- **Every user is a candidate contributor.** Because one native app serves both viewing and sensing
  (§1, Platform decision), the goal is to maximize the opt-in funnel: a frictionless first-run consent,
  a clear value exchange ("contribute anonymous timing, get better predictions"), and sensing kept on
  by default *for users who have opted in*. We never sense without opt-in, but we make opting in easy.
- **No identity, but rotation is a deliberate tradeoff against abuse resistance.** The device hash is
  for dedup/abuse only, salted and rotated; it is not tied to an account or advertising id. Note the
  tension with §7.3's per-device rate caps: a hash that rotates too frequently lets a Sybil attacker
  simply wait for rotation to reset their rate-cap budget. Pick a rotation period (e.g. daily) that
  still bounds submissions per calendar day per device — rotate for privacy, but not faster than the
  rate-cap window needs.
- **Aggregation before exposure.** User-facing numbers come from rollups with a minimum sample count
  (§8), never from a single person's trace.
- **Retention.** Raw `queue_observation` rows are pruned after a short window; only aggregated
  rollups are kept long-term (§11.3). `ride_prediction` rows also need a retention policy — see §11.3.

---

## 7. Backend architecture

The whole thing slots onto the existing Cloud Run + Cloud SQL stack. No new database engine, no GPU,
no live ML serving.

### 7.1 Component map

```
  App (on-device detection)
        │  POST /observations   (finished journeys, no coordinates)
        ▼
  ingest service ───────────────► Cloud SQL: queue_observation (raw, short retention)
  (new endpoint on                         │
   live-data-collector,                    │ Cloud Scheduler (cron)
   or a new tiny Cloud Run svc)            ▼
                                  rollup job ──► Cloud SQL: measured_wait_rollup (aggregated)
                                                          │
  themeparks.wiki ─► live-data-collector ─► ride_data_history (posted + forecast, existing)
                                                          │
                                  model training job (batch) ──► ride_prediction (served)
                                                          │
                                  wait-times-api  ◄────────┘  (joins posted + rollup + prediction)
                                        │
                                        ▼
                                     web app + mobile app
```

| Piece | Where it lives | Notes |
|---|---|---|
| `POST /observations` ingest | new handler on `live-data-collector-service` (it already owns DB writes) | validates, rate-limits, inserts `queue_observation` |
| `/rollup` aggregation | new scheduled handler, same service | buckets recent journeys → `measured_wait_rollup` |
| Model training | Cloud Run **Job** (batch), or local for v0 | offline; writes `ride_prediction`; no serving cost |
| Serving | extend `wait-times-api` `/wait-times` response | join rollup + prediction onto existing history |

Why reuse `live-data-collector` for ingest at first: it already has the DB repository, Secret Manager
wiring, and Cloud SQL connection. Split ingest into its own Cloud Run service only when write volume
or deploy cadence justifies isolation (it scales to zero either way).

### 7.2 Ingest contract

```jsonc
// POST /observations
{
  "rideId": "9167db1d-...",          // same UUID as FilteredAttractions
  "parkId": "7340550b-...",
  "queueEnteredAt": "2026-06-29T18:04:00Z",
  "boardedAt":      "2026-06-29T18:41:00Z",
  "confidence": 0.82,                // on-device fused score (geofence quality, GPS HDOP, cadence cleanliness, boarding certainty)
  "entryMethod": "STANDBY",          // STANDBY | LIGHTNING_LANE | SINGLE_RIDER
  "deviceHash": "<rotating salted hash>",
  "appVersion": "1.4.0",
  "attestation": "<Play Integrity / App Attest token>"  // abuse resistance, server-verified
}
```

Server-side on ingest: verify attestation, rate-limit per device hash, run plausibility checks
(0 < wait < 4h, timestamps ordered, ride id known), then insert. Reject/score-down anything failing.

### 7.3 Abuse / poisoning resistance

A crowdsourced number can be gamed. Defenses, layered:

- **App attestation** (Play Integrity / App Attest) so only genuine app instances can submit.
- **Per-device rate caps** and salted-hash dedup.
- **Robust aggregation** — trimmed median + MAD-based outlier rejection, never mean.
- **Cross-check against the posted feed** — journeys whose measured wait is wildly inconsistent with
  the posted shape are down-weighted.
- **Minimum sample count** before a rollup is published (also handles cold start).

---

## 8. Data model

New tables, following existing conventions (BigInt ids, snake_case `@map`, UTC). Additive — no
change to `ride_data_history`.

```prisma
// Raw measured journeys — minimal, NO coordinates stored (data minimization), short retention
model QueueObservation {
  id              BigInt   @id @default(autoincrement())
  rideId          String   @map("ride_id")
  parkId          String   @map("park_id")
  queueEnteredAt  DateTime @map("queue_entered_at")
  boardedAt       DateTime @map("boarded_at")
  measuredSeconds Int      @map("measured_seconds")
  confidence      Float
  entryMethod     String   @map("entry_method")     // STANDBY | LIGHTNING_LANE | SINGLE_RIDER
  deviceHash      String   @map("device_hash")
  appVersion      String?  @map("app_version")
  createdAt       DateTime @default(now()) @map("created_at")

  @@index([rideId, boardedAt])
  @@map("queue_observation")
}

// Aggregated rollup — what the API/UI reads. Mirrors the shape of ride_data_history.
model MeasuredWaitRollup {
  rideId         String   @map("ride_id")
  bucketStart    DateTime @map("bucket_start")        // 15- or 30-min UTC bucket
  sampleCount    Int      @map("sample_count")
  waitP50        Int      @map("wait_p50")            // robust median, minutes
  waitP25        Int      @map("wait_p25")
  waitP75        Int      @map("wait_p75")
  meanConfidence Float    @map("mean_confidence")
  computedAt     DateTime @default(now()) @map("computed_at")

  @@id([rideId, bucketStart])   // upsert key, same pattern as @@unique([rideId, lastUpdated])
  @@index([rideId])
  @@map("measured_wait_rollup")
}

// Served model output — precomputed predictions (offline batch writes; API reads). Zero live inference.
model RidePrediction {
  rideId        String   @map("ride_id")
  targetTime    DateTime @map("target_time")          // future time the prediction is for
  horizonMin    Int      @map("horizon_min")          // 0 (nowcast), 30, 60, 90
  predictedWait Int      @map("predicted_wait")
  lowerWait     Int      @map("lower_wait")            // interval (quantile)
  upperWait     Int      @map("upper_wait")
  inflatedFlag  Boolean  @map("inflated_flag")         // posted artificially high right now
  dropSoonScore Float    @map("drop_soon_score")       // 0..1, "lower soon" likelihood
  modelVersion  String   @map("model_version")
  computedAt    DateTime @default(now()) @map("computed_at")

  @@id([rideId, targetTime, horizonMin])
  @@index([rideId])
  @@map("ride_prediction")
}
```

Note: the `@@index([rideId])` on both `MeasuredWaitRollup` and `RidePrediction` is redundant —
`rideId` is already the leading column of each `@@id` composite key, so Postgres serves `rideId`-only
lookups from the primary key index. Harmless (a small write-amplification cost, no correctness issue)
and trivially droppable whenever the schema is next touched; not worth a migration on its own.

Geofences for v1 live as code config next to `FilteredAttractions` (consistent with current pattern),
center + radius circles to start, separate circles for queue-entry and boarding. Move to a DB table
later — Disneyland's overflow switchbacks mean geofences need retuning without a redeploy.

```go
// go-services/shared/geofences.go
type Circle struct{ Lat, Lng, RadiusM float64 }
type RideGeofence struct {
    QueueEnter Circle
    Boarding   Circle
}
var RideGeofences = map[string]RideGeofence{ /* keyed by the same ride UUID */ }
```

---

## 9. Modeling and prediction

### 9.1 Model family

Use **gradient-boosted trees** (LightGBM/XGBoost), not deep learning. The problem is tabular, mixed
categorical/numeric, with strong nonlinear interactions and modest data — exactly GBM territory. Trees
give free feature-importance for interpretability. Defer LSTMs/transformers until we have multiple
years of data; they will underperform GBMs here.

Use **quantile regression** to produce P25/P50/P75, i.e. honest prediction intervals, not just a
point estimate.

### 9.2 Two-stage structure

1. **Daily crowd-index model** — predict a single "how busy is the park today" number from calendar
   features. **Not trained on `attendance.csv`** — that file has no Disney parks and ends in 2022
   (§2), so it cannot seed a Disneyland/DCA calendar. Instead derive the index from our own data: a
   daily aggregate of posted waits across the filtered rides (e.g. median or park-open-hours-weighted
   mean standby, already implicitly a crowd proxy) regressed against calendar features (day-of-week,
   holiday flags, school-break windows). This only needs `ride_data_history`/the DCA CSV, which we
   actually have; `attendance.csv` may still be useful as an out-of-domain sanity check on
   seasonality *shape* (e.g. "do July and December both spike relative to shoulder months"), not as
   training data.
2. **Intraday wait model** — predict ride wait from `f(crowd_index, time_of_day, ride, recent_trend,
   current_bias, event_flags)`.

This is modular and interpretable: the crowd index is reusable across rides and explainable to users
("today is a 8/10 crowd day").

### 9.3 Features (ranked by expected signal)

| Feature | Encoding | Notes |
|---|---|---|
| Time of day | minutes-since-open + cyclical | the single biggest intraday driver |
| Recent trend | slope of last 30–60 min posted | dominant for short horizon |
| **Throughput velocity** (from GPS) | Δ measured wait per journey | leading indicator for "drop soon" |
| **Current posted bias** (from GPS) | posted − expected actual | drives the "inflated" flag |
| Crowd index | model output (0–10) | collapses all date features |
| Day of week | categorical | Sat ≫ Tue |
| Season / holiday | **holiday flags + cyclical day-of-year** | raw integer day-of-year is poor; use flags + sin/cos |
| School-calendar windows | binary | SoCal + out-of-state breaks |
| Park hours / special events | numeric + flags | changes the whole curve |
| Days since ride opened | numeric | hype decay (e.g. Tiana's) |
| Weather | temp / precip | suppresses crowds + outdoor rides |
| Schedule dips | flags | parade/fireworks/meal times thin non-spectator queues |

On "day of the year" specifically: yes, it helps, but encode it as **holiday/known-spike flags plus a
cyclical (sin/cos) term**, not a raw 1–365 integer. Better still, let it feed the crowd-index model
rather than the wait model directly.

### 9.4 How GPS produces the edge

- **Bias surface** `bias = posted − measured`, learned as a function of (ride, time-of-day, crowd
  index). Because it changes slowly, even sparse GPS pooled over weeks yields a reliable correction
  that we apply to the dense posted feed in real time. *Sparse GPS calibrates; dense posted delivers.*
- **"Inflated right now"** = posted exceeds the normal padding band for this ride/time → a residual
  spike, not merely a big number.
- **"Drop soon"** = measured throughput rising / measured wait falling faster than the posted number
  has caught up. The posted sign lags reality 5–15 min; our measured velocity leads it. That lead
  time *is* the edge. The same stall-in-throughput detects breakdowns before status flips to DOWN,
  and the post-breakdown decay is predictable.

### 9.5 Sparse-data strategy

Where a ride has thin GPS data, don't train it in isolation — use a **hierarchical / partial-pooling**
approach that borrows strength across similar rides and similar time buckets. This lets the top 3–5
rides carry the rest until each ride accrues its own density.

### 9.6 Evaluation

- **Metrics**: MAE / MAPE for points; pinball (quantile) loss for intervals; interval calibration
  (are 50% of actuals inside the P25–P75 band?).
- **Backtesting**: temporal splits only (train past → test future); never random splits on time series.
- **Baselines to beat**: (a) posted = prediction, (b) upstream forecast. We must beat both to justify shipping.
- **Free sanity check**: confidence-gated GPS journeys should track the *shape* of the posted curve
  (offset by the learned bias). If they correlate, the detector works — before we trust it live.

---

## 10. How much data — viability thresholds

Two separate streams, two answers.

### Stream A — posted/historical (mostly already have it)

| Capability | Data needed |
|---|---|
| Day-of-week patterns | ~4–8 weeks per ride |
| Usable GBM baseline | ~3 months dense data (CSV already exceeds this) |
| Seasonal confidence | 1 year minimum, 2+ ideal (holidays recur once/year) |

The 653k-row DCA CSV (one year, Jul 2024–Jun 2025) means **time-of-day/day-of-week/GBM-baseline
components of Problem C are trainable now for DCA.** By this table's own threshold, one year clears
only the *minimum* seasonal bar (each holiday appears exactly once, so the model can't yet distinguish
a real holiday effect from that year's noise) — treat first-pass seasonal output as provisional until
a second year of data lands. Disneyland Park has no equivalent historical CSV (§2); its baseline has to
build up from live `ride_data_history` collection, which is running but young.

### Stream B — GPS journeys (the binding constraint)

Need ~**8–15 clean standby journeys per bucket** for a stable median. Because the app is native (§1),
sensing is **passive and background**: the user does not keep the app open, so we capture essentially
every standby journey an opted-in user makes — not just the rare ones where they happened to be
staring at the screen. That removes the foreground-dependence that would have made web capture
effectively zero. The funnel is now:

```
usable standby journeys/hr =
    ride standby boards/hr
  × install penetration   (guests who have the app)
  × background opt-in      (granted Always-location + opted into sensing)
  × clean-trace rate       (survives on-device confidence gating)
```

The new binding constraint is **background opt-in**, not foreground attention — which makes the
first-run permission UX the single highest-leverage product lever (§6).

Worked example, Big Thunder: ~1,800 boards/hr, ~60% standby (the rest Lightning Lane / single rider)
≈ 1,080 standby boards/hr, assuming ~75–80% clean-trace:

**Optimistic case** (original — 55–65% Always-location grant rate):

| Stage | Early | Growth | Popular |
|---|---|---|---|
| Install penetration | 2% | 5% | 10% |
| Background opt-in | 55% | 60% | 65% |
| Usable standby journeys/hr | ~9 | ~24 | ~56 |
| Per 15-min bucket | ~2 | ~6 | ~14 ✅ |
| Per 30-min bucket | ~4 | ~12 ✅ | ~28 ✅ |
| Per 60-min bucket | ~9 ✅ | ~24 ✅ | ~56 ✅ |

(✅ = clears the ~8–15 threshold for a stable median.)

The 55–65% grant-rate assumption was too optimistic. Consumer-app "Always" location grant rates
typically land in the **10–30%** range even with good value-exchange UX — iOS actively re-prompts
users to downgrade "Always" grants ("App has used your location N times in the background"), and
Android's foreground-service requirement for sustained background sensing (post-Android 10, a
persistent notification) adds its own attrition. Re-running the same worked example at 15/25/40%
grant rates:

**Pessimistic case** (15–40% Always-location grant rate):

| Stage | Early | Growth | Popular |
|---|---|---|---|
| Install penetration | 2% | 5% | 10% |
| Background opt-in | 15% | 25% | 40% |
| Usable standby journeys/hr | ~2.5 | ~10.5 | ~33.5 |
| Per 15-min bucket | ~0.6 | ~2.6 | ~8.4 ✅ |
| Per 30-min bucket | ~1.3 | ~5.3 | ~17 ✅ |
| Per 60-min bucket | ~2.5 | ~10.5 ✅ | ~33.5 ✅ |

Under this case, only the **Popular** stage clears the stable-median threshold at any bucket size, and
**Early/Growth need hourly buckets** (Growth barely clears; Early doesn't clear at all until install
penetration itself grows past the 2% floor). This changes the phase-gate reading materially: Phase 2
("bias correction … top rides clear the sample-density threshold," §12) should be planned against
hourly buckets and the Popular-tier install base, not the optimistic Early-tier numbers. Track the
actual grant rate from day one (§14) and treat both tables as bracketing, not the pessimistic one as
a worst case that won't happen.

Implications:

- **Bias correction still works from day one, but slower than the optimistic case implies.** Even the
  pessimistic Early column (~2.5 clean journeys/hr on a top ride), pooled over 6–8+ weeks instead of
  2–4, is still enough for the slow-changing bias surface — debiasing doesn't require scale, just more
  patience than originally stated.
- **Granularity scales with penetration**, more conservatively than first drafted: hourly buckets
  dominate until Popular-tier penetration, where 15–30-min buckets become viable. Coarsen the bucket
  when data is thin rather than publishing a noisy number — the `sampleCount` gate (§8) enforces this
  automatically regardless of which case plays out.
- **Live "drop soon"** on a single ride wants Popular-level penetration under the pessimistic case (not
  Growth), since it needs enough recent journeys to estimate throughput velocity in near-real-time.
- **Classifier training** is limited by **carriage diversity, not raw count**: ~50–150 labeled to
  bootstrap, low thousands self-labeled for robustness, spread across pocket/hand/bag/stroller. This is
  independent of the grant-rate case since it accumulates across all users over time, not per-bucket.

Practical reading: a few hundred opted-in daily in-park users still gives workable (if hourly-bucketed)
debiasing on the top rides early on; real-time per-bucket drop detection is realistically a
Popular-tier-penetration capability, not a Growth-tier one, until we have measured our own grant rate
and can move off these projections.

---

## 11. Scalability and cost

Design so cost tracks value, not user count, and stays near the current ~$10–15/mo baseline until
real scale arrives.

### 11.1 Principles

1. **Inference is offline/batch.** A Cloud Run Job recomputes `ride_prediction` on a schedule and
   writes rows; the API serves static reads. No GPU, no per-request model cost.
2. **Thin uploads.** On-device aggregation means one small POST per completed journey — low bandwidth,
   low write volume (orders of magnitude below the per-minute posted snapshots).
3. **Scale to zero.** Ingest stays on scale-to-zero Cloud Run; no traffic = no compute cost.
4. **Reuse Cloud SQL** until volume forces a tier bump; rollups are tiny.

### 11.2 Cost drivers and controls

| Driver | Risk | Control |
|---|---|---|
| Cloud Run ingest | spikes during park hours | scale-to-zero + max-instances cap; batch DB writes |
| Cloud SQL writes | journey volume grows | thin uploads; insert batching; `db-f1-micro` until ~50 conn / storage pressure |
| Storage growth | raw observations accumulate | short retention on raw, long retention on rollups (§11.3) |
| Model training | could be expensive if naive | scheduled batch Job, CPU-only, incremental retrain |
| Egress | large API payloads | existing compression + `window_hours` param already in `wait-times-api` |
| **`@transistorsoft/react-native-background-geolocation`** | **commercial license, not covered by the infra numbers below** | budget for it explicitly — see `docs/mobile-framework-evaluation.md`; it's the recommended sensing backbone (§1) and its licensing cost is separate from and additive to the Cloud infra cost |

Rough incremental **infra** cost at low–moderate scale: **single-digit dollars/month** on top of the
existing baseline, dominated by Cloud SQL. The architecture only forces a Cloud SQL tier bump when
sustained write volume or connection count climbs — at which point the value (penetration) justifies
it. This figure excludes the transistorsoft license, which is a separate recurring line item to budget
before Phase 1 (§12) begins.

### 11.3 Data lifecycle

- `queue_observation` (raw): retain ~30–90 days, then prune (the existing
  `.github/workflows/database-maintenance.yml` is the natural home for this job).
- `measured_wait_rollup`: retain long-term (small, valuable for training).
- `ride_prediction`: **needs its own retention policy, distinct from the rollup table.** At 15-min
  recompute × 4 horizons (0/30/60/90 per §8) × ~17 rides, stale rows accumulate continuously and most
  have no long-term value once their `targetTime` has passed and the outcome is known (a superseded
  nowcast isn't needed for training the way a rollup is — the rollup already captures the same ground
  truth more compactly). Prune rows once `targetTime` is well in the past (e.g. same ~30–90 day window
  as raw observations), keeping only what's needed for retrospective accuracy backtesting (§9.6), which
  can be satisfied by a much smaller periodic sample rather than every row.
- Consider monthly partitioning / a `last_updated`-style bounded index on the raw table as it grows,
  mirroring the 24-hour bounding window already used in `GetLatestRideDataForAllRides`.

---

## 12. Phased rollout

Each phase ships standalone value and has an explicit exit criterion before the next begins.

### Phase 0 — Baseline model, no GPS, no app yet (weeks)
- Train the crowd-index + intraday GBM on `disney_wait_times.csv` (DCA-only, one year — §2) plus our
  own `ride_data_history` for Disneyland Park; derive the crowd index from own posted-wait aggregates
  rather than `attendance.csv`, which has no Disney data (§2, §9.2). `attendance.csv` may still be
  used as an out-of-domain seasonality-shape sanity check, not as training input.
- Add `RidePrediction` table; a batch Job writes predictions; `wait-times-api` serves them; the
  existing web app shows "predicted wait" and a best-time-to-ride view. This ships value before the
  native app exists and validates the model.
- **Exit:** model beats both baselines (posted-as-prediction and upstream forecast) on backtests.

### Phase 1 — Native app shell + ingest + detection MVP (internal)
- Native app shell (Expo/React Native, `apps/mobile`) and backend ingest are **already underway and
  partly done**: `QueueObservation` + `MeasuredWaitRollup` tables, `/observations` ingest, and `/rollup`
  job all exist (§2). What's not started: wiring `@transistorsoft/react-native-background-geolocation`
  as the sensing backbone and the thin custom native modules for DSP-heavy classification (§1) — budget
  the transistorsoft license before this work starts (§11.2) — and the mobile app is still viewer-only
  with no sensing code (§2).
- On-device thick-client state machine for ~3 outdoor rides (Big Thunder, Space, Jungle Cruise);
  internal testers; bootstrap self-labeling with the "I'm in line" button. This is the actual remaining
  Phase 1 work — the hard, unstarted part.
- Design the geofence re-registration strategy up front (nearest-N dynamic registration, §5.8) even at
  3 rides, since it's needed well before Phase 4's full-park coverage hits iOS's 20-region cap.
- **Exit:** detected journeys' measured waits correlate with the posted curve's shape.

### Phase 2 — Bias correction + "inflated" flag (limited release)
- Learn the bias surface; surface "actual ~X vs posted Y" and the artificially-high badge.
- Abuse resistance live (attestation, rate caps, robust aggregation).
- **Exit:** top rides clear the sample-density threshold; bias model validated against held-out journeys.

### Phase 3 — Throughput / "drop soon" + indoor rides
- Add the velocity-based drop predictor; expand to indoor-queue rides using vibration-based boarding.
- **Exit:** demonstrated lead time over the posted sign on drop events; acceptable precision/recall.

### Phase 4 — Scale and harden
- Full park coverage, geofences moved to DB, retention/partitioning automated, battery + opt-in
  metrics within targets, continuous retraining.

---

## 13. Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Cold start / low penetration | thin GPS, no live medians | lean on bias-correction (pooled, slow-changing); ship Phase 0 value first |
| Indoor GPS dropout | can't position in ride building | use motion indoors; vibration for boarding |
| Battery drain | uninstalls, bad reviews | tiered sensing; expensive sensors only inside geofence |
| Privacy / app-store rejection | blocked launch | on-device detection, no coordinates uploaded, explicit consent, data minimization, explicit Guideline 2.5.4 justification prepared for review (§5.8) |
| Data poisoning / Sybil | manipulated numbers | attestation, rate caps, robust stats, posted-feed cross-check |
| Geofence drift (overflow queues) | misattribution | tolerant polygons; move geofences to DB for fast retuning |
| iOS 20-region geofence cap | can't monitor full ride set, blocks Phase 4 full-park coverage | dynamic nearest-N region registration (§5.8), designed in starting Phase 1 |
| Lower-than-assumed Always-location grant rate | slower ramp than optimistic case implied | plan phase gates against the pessimistic funnel case (§10); measure actual rate early |
| Lightning Lane contamination | deflated standby medians | `entryMethod` tagging (duration-primary, entry-geofence secondary — §5.7); exclude non-standby |
| Vehicle-vibration false positives (trams, railroad, Autopia, strollers) | mislabeled boarding events | geofence-gated boarding detection, not vibration alone (§5.1, §5.7) |
| Model staleness / new-ride hype | drift | continuous retrain; days-since-open feature |

---

## 14. Success metrics

- **Prediction accuracy**: MAE/MAPE vs posted-as-prediction and upstream forecast (must beat both).
- **Interval calibration**: ~50% of actuals within P25–P75.
- **Inflated-flag quality**: precision/recall against confidence-gated measured actuals.
- **Drop prediction**: precision/recall and median lead time vs the posted sign updating.
- **Coverage**: number of rides clearing the per-bucket sample-density threshold.
- **Funnel**: install penetration, **Always-location grant rate** (the binding constraint per §10),
  sensing opt-in rate, and clean-trace rate — tracked per the funnel model in §10. Measure this rate
  as early as possible against the optimistic (55–65%) and pessimistic (15–40%) brackets in §10 to know
  which phase-gate timeline is real.
- **Grant retention**: rate at which users who initially grant Always-location later downgrade it
  (iOS's periodic re-prompt is the main driver) or revoke sensing opt-in entirely. The funnel metric
  above is a point-in-time snapshot; retention is what determines whether the usable-journey rate holds
  up over the following weeks rather than decaying after initial install.
- **Health**: battery impact per session, retention of opted-in users.
- **Cost**: incremental $/month stays sub-baseline until penetration justifies a tier bump.

---

## 15. Open questions

- Weather and park-schedule data sources — which APIs, and licensing.
- Exact geofence authoring workflow (survey on foot vs trace from sat imagery + tester calibration).
- Where model training runs long-term (Cloud Run Job vs Vertex AI) once retraining is frequent.
- Whether to expose the crowd index to users directly as a feature ("today is an 8/10 crowd day").
```
