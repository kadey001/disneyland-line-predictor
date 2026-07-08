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

> Revised after an expert design/mobile-UX review pass. The organizing
> principle is **fatigue-first**: a notification must clear a high bar to earn a
> spot on someone's lock screen. We would rather send two useful pushes a day
> than ten forgettable ones. Everything below flows from that.

### B.1 Actionable pushes vs. status glances

The first cut isn't *what happened* — it's *can the user do anything about it*.
Only **actionable** events (ones that mean "go ride this now/soon") ever become
a push. Status ("your ride is busy / went down") lives in an in-app **Recent
activity** feed on the ride detail, never on the lock screen.

**Push-worthy (actionable):**

| # | Alert | Trigger | Default | Example push |
|---|---|---|---|---|
| 1 | **Back up** | DOWN ≥ 15 min → OPERATING, confirmed by 2 consecutive snapshots | ✅ on | "Matterhorn is back — 20 min now (usually 35). Lines refill fast after a reopen." |
| 2 | **Big drop** | posted fell ≥ max(15 min, 30%) within 30 min, OPERATING throughout, lands ≤ typical P50 | ✅ on | "Rise of the Resistance dropped 70 → 40." |
| 5 | *Future:* **Good window ahead** | prediction curve dips below typical P25 within 2 h (model is strong at 2 h) | ✅ on (when it ships) | "Big Thunder should hit ~20 min around 8:15pm." |
| 6 | *Future:* **Dropping soon** | Phase 3 GPS-throughput lead signal | ✅ on (when it ships) | "Space Mountain's line is moving faster than the sign." |

**In-app feed only (not pushes by default):**

| # | Signal | Why not a push |
|---|---|---|
| 3 | **Running unusually high** | On a busy day *every* ride sits above its band for hours — pushing it is guaranteed noise, and there's nothing to *do* about "it's busy." Show it as a badge on the card / a feed line. |
| 4 | **Went down** | "Sorry" is not actionable. Feed only. |

Notes:
- **#3 is the single biggest fatigue risk** and must be default-OFF. If a user
  opts in, it fires only when the ride is high **relative to today's crowd
  index** (anomalous *for the current crowd level*), not against a static
  climatology band — a 9/10-crowd day should not light up every starred ride.
  Copy stays **"unusually high,"** not "inflated," until Phase 2 measured
  actuals can back the stronger claim.
- **#5/#6 are the highest-value pushes** (they pair with Part A: a dip you can
  *reach*), so they lead the actionable set as soon as their signals ship.

### B.2 The relevance gate — the biggest anti-fatigue lever

A starred ride is a **long-term favorite**, not "I'm riding this today." So by
default we only send actionable pushes to a device that is **at the park today**.
This is set without background location:

- A one-tap **"I'm at the park today"** affordance (or a single while-in-use
  geolocation check against a park bounding box) sets `atParkUntil = today
  01:30 PT` on the device. Consistent with Part A's while-in-use stance and the
  design doc's no-coordinates-on-the-server rule.
- Planners can opt into a specific **trip date** to receive #1/#5 that day (P2).
- Without an active park-day (or trip date), actionable events are logged, not
  pushed. This single gate removes the classic "Matterhorn is back!" ping to
  someone at home on a Tuesday.

### B.3 Defaults, caps, and cooldowns (the Balanced preset)

Sensitivity is chosen as a **preset**, never raw thresholds (goal: easy + clear):
**"Just the big stuff" · "Balanced" (default) · "Tell me everything."**

| Setting | Balanced default | Rationale |
|---|---|---|
| #1 Back up / #2 Big drop | on | actionable |
| #3 Running high | **off** | park-wide noise on busy days |
| #4 Went down | off (feed only) | not actionable |
| #5 Good window / #6 Dropping soon | on when shipped | model's strongest, honest |
| **Daily cap** | **3 / active park-day** | fatigue-first (not 6) |
| **Min gap between any two pushes** | **20 min** | a cap alone lets 3 land in 5 min |
| Per-(ride, type) cooldown | 2 h | avoid repeats |
| **Per-ride cross-type cooldown** | **45 min** | down→up→drop must not fire 3× in 20 min |
| Coalesce window | hold 60–90 s, then bundle | "4 of your rides just reopened" after a weather hold |
| Relevance gate | park-day session **on** | see B.2 |
| Quiet hours | **00:30–08:00 PT** (park-close-anchored) | a 22:00 default would silence prime evening riding |

Quiet-hours events are **dropped, not queued** — a "reopened" delivered at 8am
is stale and misleading. Times use a real `America/Los_Angeles` tz library (DST),
not a fixed offset.

A per-alert **value score** decides what clears the bar:
`value = actionability × magnitude × band_confidence × at_park`, where
`band_confidence` discounts wide P25–P75 intervals (the "ranges over points"
principle). Everything below the bar is **logged, not sent** — which is exactly
what B1 (log-only) uses to tune the bar before delivery is ever switched on.

### B.4 Permission & onboarding UX

- **Never prompt cold.** Ask at first intent: when a user stars their first
  ride, offer inline "Also alert me when it's a good time to ride?" → a
  plain-language pre-permission sheet ("A few alerts at most, only on days
  you're at the park — a reopen, a big drop. Nothing else.") → *then* the OS
  prompt.
- **Start with iOS provisional authorization** (`expo-notifications`
  `ios.allowProvisional`): alerts arrive quietly in Notification Center with no
  prompt at all; the user promotes them to prominent once they prove useful.
  Ideal for a fatigue-averse product — earn the prominent grant.
- **Starring ≠ subscribing.** Starring means "I care about this ride" and only
  *offers* alerts; it never silently enables pushes.
- **Android 13+** needs the `POST_NOTIFICATIONS` runtime prompt (create channels
  first, below). On denial (either platform), degrade gracefully to the in-app
  activity feed and make re-enable one tap via `Linking.openSettings()`; detect
  revocation on foreground and deactivate the server subscription.

### B.5 Settings & toggle UX (grounded in this app)

The app is state-driven (no router): `Screen` union + a `detailRideId` overlay
in `App.tsx`. So:

- **Add an Alerts screen** (`'alerts'` in the `Screen` union) reached from a
  **bell icon in `Header.tsx`** next to the existing theme toggle (same pill
  styling). It holds: master toggle · sensitivity preset (segmented control) ·
  quiet hours · per-type switches with one-line plain descriptions · a list of
  starred rides each with a per-ride toggle.
- **Per-ride control where the heart already is:** on `RideDetailScreen`, when
  `saved`, reveal an "Alert me about this ride" row under the Save button that
  expands to per-type switches (inheriting the global defaults); mirror as a
  long-press bottom sheet on `RideCard`.
- **Persist with the existing pattern:** a `useAlertPrefs` hook built exactly
  like `useFavorites`/`ThemeContext` (hydrate-once, gate writes on a `hydrated`
  ref, add `STORAGE_KEYS.alertPrefs` to `storage.ts`); on-device prefs sync to
  the server subscription row.

Suggested settings copy (respecting the "Line Magic" fictional-park framing):

> **Alerts** — On days you're at the park, we'll tell you when a saved ride is
> worth grabbing. We keep it rare — a few a day at most.
> ☑ **A ride comes back up** · ☑ **A line drops fast** ·
> ☐ **A ride is unusually busy** (heads-up only) · ☐ **A ride goes down**
> **How much?** ( Just the big stuff · **Balanced** · Everything )
> **Quiet hours** — 12:30am–8:00am, park time.

### B.6 Platform best practices

- **Android channels — one per alert type** (`setNotificationChannelAsync` at
  startup) so users tune each in OS settings. Importance: Back up / Big drop /
  composite dip = `HIGH`; anything status-y = `LOW` (silent).
- **iOS interruption levels** mapped to actionability: `passive` for status,
  `active` for back-up/big-drop, and **`time-sensitive` reserved solely for the
  composite "you're minutes from a dip that holds" (A3/B5)** — overusing it
  just makes a new kind of spam.
- **Actionable notifications** (`setNotificationCategoryAsync`): **View**
  (deep-links to the ride detail) and **Mute today** / **Mute this ride** — a
  one-tap fatigue escape hatch.
- **Group/thread** all alerts under one Line Magic stack; **don't leave a
  lingering app badge** (a stale badge is itself fatigue — clear on open).
- **Deep-link without a router:** payload `{ rideId, type }`; a
  `addNotificationResponseReceivedListener` in `App.tsx` sets `detailRideId` +
  `screen='grid'`.
- **Expo specifics:** store the **ExpoPushToken** (not the native token);
  batches ≤ 100/request; **pull receipts** and handle `DeviceNotRegistered` /
  `MessageRateExceeded` → mark token inactive; refresh the token on every
  foreground.

### B.7 Architecture — ride the 3-minute collector, add no new service

The collector already ingests every ride every **3 minutes** (`*/3 8-23,0-1`
PT). The evaluator hooks in right after ingest — worst-case latency ≈ 4 min at
**zero incremental infrastructure**.

**Keep the signal core pure; layer delivery outside it.** The heart is a pure
reducer `(prevRideState, newSnapshot, clock) → (newRideState, candidateEvents[])`,
modeled on `BuildRollups`/`reduceSensing`. A **separate delivery stage** then
applies subscriptions, the park-day gate, quiet hours, caps, cooldowns, and
coalescing. This makes B1 log-only trivial (run the core, log candidates, never
wire delivery) and keeps replay-trace tests clean.

Tables (Prisma + migration, sensing-table pattern):

- `push_device` — **install-stable id (PK)** + ExpoPushToken, platform, prefs,
  `atParkUntil`. **Do not key on the rotating sensing device-hash** (§6 rotates
  it daily for privacy — reusing it would orphan every subscription and token
  the next day). The rotating hash stays for sensing submissions only.
- `alert_subscription` — (device id, ride_id) → per-type toggles, active flag.
  **Delivery bookkeeping lives here / on the device row**, not on ride state:
  `last_fired` per (device, ride, type) and per-device `daily_count`. Caps,
  cooldowns, and quiet hours are **per subscriber**, not per ride — two users
  starring Space Mountain have independent budgets.
- `ride_alert_state` — **one row per ride, signal state only**: last status,
  `down_since`, `high_since`, recent posted window, `confirm_count`. No
  per-user data here.

Guardrails (mostly already in the plan — kept):

- **Stale-feed suppression:** last successful ingest > 10 min old → fire nothing
  (the Dec–Apr collection gap is the cautionary tale).
- **Confirm transitions across 2 snapshots (~6 min)** before firing — a single
  glitchy tick must not produce a false "reopened."
- **Hysteresis:** "high" clears only after 30 min back in-band; a sub-15-min
  DOWN flap is not a reopen.
- **Thin-cell gate:** no climatology-based alert below the min-sample bar (the
  Pirates lesson).

### B.8 Success metrics (prove it helps before scaling it)

Run **B1 log-only for several real park-days first** to size volume before a
single push goes out — this directly serves the fatigue goal. Log every
candidate (fired *and* suppressed) with its features. Targets once live (add to
the design doc §14 metrics):

- Median **≤ 2 pushes / active park-day**.
- Actionable **open-rate ≥ 25%** (push → app opened, ideally the ride detail,
  within 30 min).
- **Per-type mute/disable rate < 10%** — if more than that mute a type, kill or
  demote it. (This is the direct kill-switch signal for #3 if it ever ships on.)

### B.9 Dependencies and sequencing

Hard prerequisite shared with M2: **EAS dev build + Apple/Google accounts**
(iOS push needs APNs via EAS; time-sensitive interruption level is an EAS
entitlement — already the sensing blocker, one unblock serves both). Favorites
persistence is now satisfied (AsyncStorage shipped); starred-set server sync
remains.

| Phase | Scope | Blocked by |
|---|---|---|
| **B1** | Tables + pure evaluator reducer + replay-trace tests; **log-only**, delivery stage stubbed | nothing — buildable now |
| **B2** | Expo push plumbing, provisional auth, device registration, receipts, token lifecycle | EAS/accounts (same as M2) |
| **B3** | Alerts screen + per-ride controls, presets, quiet hours, channels/categories, deep-link | B2 |
| **B4** | Web Push (VAPID) for the web app | B3, optional |
| **B5** | Alerts 5–6 (predictive / drop-soon) + the A3 composite push | prediction curve (✅) / Phase 3 sensing |

B1 is the right next slice: pure logic over data we already collect, testable
with replay traces (including a **busy-day whole-park-high** trace that asserts
#3 suppression and a **stale-feed** trace that asserts silence), and it banks
the candidate-event history that tunes every threshold before one notification
ships.

### B.10 Cost

Effectively **$0 incremental**: the evaluator rides in the existing collector
container; Expo Push / FCM are free; APNs needs only the Apple developer account
($99/yr) already required to ship the app; the small tables add nothing
measurable to `db-f1-micro`. Consistent with the design doc's cost-tracks-value
rule.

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
