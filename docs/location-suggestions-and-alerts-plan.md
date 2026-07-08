# Plan: "Go Now" Location Suggestions & Starred-Ride Push Alerts

Two user-facing features built on the prediction stack that now exists
([prediction-methods-explainer.md](prediction-methods-explainer.md)):

- **Part A — "Go now" suggestions:** use the user's current location to rank
  which ride they should get in line for *right now* — a dip they can
  physically reach before the wait shoots back up.
- **Part B — starred-ride push alerts:** notify users when a favorited ride
  does something dramatic — comes back up after downtime, drops sharply, or
  runs unusually high — with user-configurable sensitivity.

Neither existed in any prior plan (checked: the design doc's location work is
sensing-only §5; notifications appear only as an Android foreground-service
constraint). This doc is their plan of record.

---

## Part A — "Go now": best ride to catch from where you're standing

### A.1 The question and the signal chain

*"Of the rides I could walk to, which one is in a dip that will still be a dip
when I get there — and won't be later?"*

Every ingredient except one already exists:

| Ingredient | Source | Status |
|---|---|---|
| Current posted wait + status | `liveWaitTime` | ✅ live |
| Wait at your **arrival time** | prediction curve (`groupedPredictions`) | ✅ live |
| Wait **later** (the "shoots back up" part) | same curve at +60–120 min | ✅ live, model's strongest horizon |
| Is this a genuine dip? | climatology typical band (`dl_v0.pkl`) | ✅ prototyped |
| Trend right now | 60-min slope | ✅ live |
| Just-reopened detection | status transitions in history | ✅ derivable |
| **Walk time from user to ride** | ride coordinates + estimate | ❌ **the gap** |

### A.2 Walk-time estimation (the missing piece)

- **v1 — good enough:** store a lat/lon per ride queue entrance (the same
  coordinates Phase 1 sensing needs anyway for `RideGeofences` — one dataset,
  two consumers; source manually from public maps, ~1 hour of work for 17
  rides). Walk minutes ≈ haversine distance × **1.4 path-winding factor** ÷
  4.7 km/h, clamped to [2, 25]. Disneyland is small (~500m across); errors of
  ±2 min don't change rankings.
- **v2 — if v1 misleads:** a tiny hand-built path graph (hub nodes: the hub,
  Rivers of America crossing, park gates between DL and DCA — cross-park
  suggestions must route through the esplanade, easily +15 min).

### A.3 The opportunity score

For each OPERATING ride, computed **on the client**:

```
arrival      = now + walk_time
wait_arrive  = prediction curve interpolated at arrival   (≈ posted now for short walks — fine, the model ties persistence there)
wait_later   = curve at arrival + 90 min
dip_depth    = typical_p50(ride, now) − wait_arrive        (is this actually low for this ride/time?)
regret       = wait_later − wait_arrive                    (what going now saves you)

score        = regret + dip_depth − walk_penalty
```

Gates (all must pass, in the spirit of "no badge on thin data"):

- `dip_depth > 0` — only suggest genuine dips, not "shortest absolute wait"
  (the home page already has a shortest-waits card; this is a different claim).
- `regret ≥ 10 min` — the window must actually be closing; a ride that stays
  at 15 all evening is not a *go now*, it's a *go whenever*.
- Re-check the curve at `arrival + 10 min` buffer — if the surge beats your
  walk, don't send you on a fool's errand.
- Wide P25–P75 band → discount the score (uncertain dips rank below sure ones).
- Climatology cell below the min-sample gate → no dip claim, exclude.

**Just-reopened boost:** a DOWN→OPERATING transition in the last ~20 min is the
classic dip — the queue is empty and refills fast. Boost these to the top with
an explicit label, since the prediction curve (trained mostly on smooth
operation) is least reliable exactly here; the label is honest where the number
is shaky.

**Why this leans on the model where it's actually strong:** the walk-time leg
(0–25 min ahead) is the horizon where we proved the model ≈ persistence, so
using "posted now" as `wait_arrive` for short walks costs nothing. The
*decision* hinges on `wait_later` at 1.5–2 h out — precisely where the model
beats persistence by 24–29%. The feature's shape matches the model's proven
edge.

### A.4 Privacy stance (important, and cheap to get right)

The user's location **never leaves the device**. The client already downloads
all rides' waits and predictions; the ranking is a local sort. This is a
**while-in-use** location permission — a far lighter ask than the sensing
layer's background "Always" permission, fully independent of the sensing
opt-in, and it works on the web app too (browser geolocation, coarse is fine).
The server cannot tell a user who uses "Go now" from one who doesn't.

### A.5 UX sketch

A "Go now" card on Home (and mobile Home), top 1–3 picks, each with its *why*:

> **Space Mountain** — 7 min walk · ~35 min when you arrive · usually 60
> · model expects ~55 by 9pm. **Catch it in the dip.**

> **Big Thunder** — *just reopened* · 4 min walk · line refills fast after
> downtime.

Tapping opens the ride detail (which already shows the full predicted curve —
the receipts for the claim).

### A.6 Phases

| Phase | Scope | Needs |
|---|---|---|
| **A1** | Coordinates file + walk estimate + dip gate (climatology only); web + mobile, foreground | ride coordinates (shared with sensing) |
| **A2** | Full opportunity score off the prediction curve; reopened boost | A1 + `groupedPredictions` (✅ shipped) |
| **A3** | Fuse with Part B ("you're 6 min from a dip" push) and Phase 3 drop-soon | Part B live, sensing Phase 3 |

---

## Part B — Push alerts for starred rides

### B.1 Alert taxonomy (each per-ride, each user-toggleable)

| # | Alert | Trigger (defaults) | Example push |
|---|---|---|---|
| 1 | **Back up** | DOWN ≥ 15 min → OPERATING | "Matterhorn is back — 20 min now (typically 35). Lines refill fast after reopens." |
| 2 | **Big drop** | posted fell ≥ max(15 min, 30%) within 30 min, status OPERATING throughout, and lands ≤ typical P50 | "Rise of the Resistance dropped 70 → 40 in 25 min." |
| 3 | **Running high** | posted > climatology P75 + 5 min for ≥ 45 consecutive min (min-sample gate) | "Space Mountain has been well above normal for an hour (75 vs typical 50)." |
| 4 | **Went down** (off by default) | OPERATING → DOWN | "Indiana Jones just went down." |
| 5 | *Future:* **Good window ahead** | prediction curve dips below typical P25 within 2 h | "Big Thunder should hit ~20 min around 8:15pm." |
| 6 | *Future:* **Dropping soon** | Phase 3 GPS-throughput lead signal | "Space Mountain's line is moving faster than the sign says." |

Honesty note on #3: until Phase 2 measured actuals exist we cannot
distinguish "genuinely busy" from "artificially padded," so the copy says
**"unusually high,"** not "inflated." When the bias surface ships, this same
alert upgrades to the artificially-high claim with data behind it.

### B.2 User preference model

Per starred ride (with a global default set), stored server-side:

- **Toggles** per alert type (defaults: 1 ✅ 2 ✅ 3 ✅ 4 ❌).
- **Sensitivity preset**, not raw knobs: *Major only* (thresholds ×2) ·
  *Balanced* (defaults) · *Everything* (×0.5).
- **Quiet hours** (default 22:00–08:00 park time).
- **Only while I'm at the park** (optional): the *client* watches a coarse
  park-area geofence and flips a boolean on its subscription — the server
  never sees coordinates, consistent with Part A's privacy stance and §7 data
  minimization.
- **Caps**: max 6 pushes/day/device; per (ride, type) cooldown 2 h;
  simultaneous events collapse into one push ("4 of your rides just
  reopened" — the after-weather-hold case).

### B.3 Architecture — ride the 3-minute collector, add no new service

The collector already ingests every ride every **3 minutes** (`*/3 8-23,0-1`
PT). The evaluator hooks in right after ingest — worst-case alert latency ≈ 4
minutes from the sign changing, at **zero incremental infrastructure**.

New pieces:

1. **Tables** (Prisma + migration, following the sensing-table pattern):
   - `push_device` — device_hash (PK, reuse the §7 device-hash pattern; no
     accounts), expo_push_token, platform, quiet hours, caps, updated_at.
   - `alert_subscription` — (device_hash, ride_id) → type toggles,
     sensitivity, active flag.
   - `ride_alert_state` — one row per ride: last status, down_since,
     high_since, recent posted window, per-type last_fired. The evaluator is a
     pure function of (previous state row, new snapshot) → (new state row,
     alerts to send) — restart-safe, and unit-testable exactly like
     `BuildRollups`/`reduceSensing`. **This state machine is the heart; build
     it pure and test it with replay traces first.**
2. **Evaluator** in `live-data-collector-service` post-`/collect`: detect
   transitions, apply hysteresis, join subscriptions, respect quiet
   hours/caps, enqueue pushes.
3. **Delivery** via **Expo Push API** (free, batched, receipt-based token
   invalidation) — the natural fit for the Expo app. Mobile client registers
   the token (`expo-notifications`) and syncs the starred set + prefs.
4. **Settings UI** on mobile: long-press/heart-sheet per ride + a global
   defaults screen.

Guardrails learned elsewhere in this project:

- **Stale-feed suppression:** if the last successful ingest is > 10 min old,
  fire nothing — never alert off ghost data (the Dec–Apr collection gap is the
  cautionary tale).
- **Hysteresis:** "running high" clears only after 30 min back inside the
  band; a status flap (DOWN 4 min → up) is not a reopen (the ≥15 min gate).
- **Thin-cell gate:** no climatology-based alert on rides/cells below the
  min-sample bar (the Pirates lesson).

### B.4 Dependencies and sequencing

Hard prerequisite shared with M2: **EAS dev build + Apple/Google accounts**
(push on iOS needs APNs via EAS; already the sensing blocker — one unblock
serves both). Also promotes two existing polish items to prerequisites:
**favorites persistence** (currently in-memory on mobile — starred rides must
survive restarts to mean anything) and starred-set server sync.

| Phase | Scope | Blocked by |
|---|---|---|
| **B1** | Tables + pure evaluator state machine + unit tests; log-only "alerts" behind a flag | nothing — buildable now |
| **B2** | Expo push plumbing, device registration, receipts | EAS/accounts (same as M2) |
| **B3** | Settings UI, sensitivity presets, quiet hours, caps | B2 |
| **B4** | Web Push (VAPID) for the web app | B3, optional |
| **B5** | Alerts 5–6 (predictive/drop-soon) | prediction curve (✅) / Phase 3 sensing |

B1 is the right next slice when this feature comes up: it's pure logic against
data we already collect, testable without any push infrastructure, and it
starts accumulating the `ride_alert_state` history that tunes thresholds
before a single notification is sent.

### B.5 Cost

Effectively **$0 incremental**: the evaluator rides in the existing collector
container; Expo Push/FCM are free; APNs needs only the Apple developer account
($99/yr) already required to ship the app at all; three small tables add
nothing measurable to `db-f1-micro`. Consistent with the design doc's
cost-tracks-value rule.

---

## How A and B compound

Each is useful alone; together they close the loop the project has been
building toward: **B tells you the dip happened, A tells you whether you can
catch it.** "Space Mountain just reopened (B) — you're 6 minutes away and the
model says the window lasts ~25 minutes (A)." That composite push (Phase A3/B5)
is the product moment none of the competitors in the
[explainer](prediction-methods-explainer.md#7-the-competition-and-what-they-charge)
currently deliver: TouringPlans has forecasts but no passive location context;
Thrill Data has alerts (behind ~$73/yr) but no walk-time awareness and no
model of whether the dip will hold.
