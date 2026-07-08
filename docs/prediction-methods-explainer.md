# How Line Magic Predicts Wait Times — A Plain-English Explainer

This doc explains every prediction and trend-analysis method in the project —
what's **implemented**, what's **planned**, and what's still **proposed** — with
real examples from our own data, why each beats what the app does today, and
how we compare to the competition on capability and price.

Sources for deeper detail: the full system design
([crowdsourced-wait-times-design.md](crowdsourced-wait-times-design.md) §9), the
model code and backtests ([ml/README.md](../ml/README.md)), and the ops plan
([prediction-model-ops-plan.md](prediction-model-ops-plan.md)).

---

## 1. The baseline: what "the current system" does

Today the app shows the **posted wait** — the number Disney puts on the sign —
plus history charts of that number. That's it. The posted wait has three
problems we're attacking:

1. **It's only "now."** It can't tell you what the line will look like when you
   finish dinner at 8:30.
2. **It goes stale.** Posted numbers lag reality by 5–15 minutes and are
   updated coarsely.
3. **It's padded.** Parks deliberately overstate waits at times (an
   under-promise/over-deliver strategy), so "45 minutes" often isn't 45 minutes.

Every method below exists to fix one of those three.

---

## 2. Method: the two-stage prediction model ✅ *implemented*

**The question it answers:** *"What will the wait be in 30 minutes? In 2 hours?"*

### How it works, in plain terms

We use **gradient-boosted decision trees** (LightGBM) — think of it as
thousands of tiny if-then rules learned from history ("if it's a Saturday, and
it's 2pm, and the park is busy, and the posted wait was 25 a minute ago, then
expect ~55"). Trees are the right tool here: the data is a table of mixed
categories and numbers with strong interactions, which is exactly where trees
beat neural networks on modest data.

It runs in **two stages**:

**Stage 1 — the crowd index.** One model looks only at the *calendar* — day of
week, time of year, California holidays, school-break windows — and predicts
how busy the park will be today on a **0–10 scale**. (July 4th week scores
~9.7/10; a rainy Tuesday in February might score 2.) This collapses all the
"what kind of day is it" signal into one interpretable number we can also show
users: *"today is an 8/10 crowd day."*

**Stage 2 — the intraday model.** A second set of models predicts the wait at a
future time from: the crowd index, the time of day, the ride, **the current
posted wait**, and **the trend over the last hour**. That last pair is the
secret sauce — the model doesn't just know what's *typical*, it anchors on
what's happening *right now* and projects forward.

### Honest uncertainty, not just a number

We train **three** models per park — one each for the 25th, 50th, and 75th
percentile — so every forecast is a *range*: "probably 43 minutes, likely
between 37 and 50." A single number pretends to a precision no model has; the
band tells you how confident to be.

### A real example (live run, July 7, 2026, 2:42pm, a 9.7/10 crowd day)

> **Guardians of the Galaxy** posted **25 min** and was drifting *down*. The
> model said: in 2 hours expect **~58 min**. Why? Because 25 minutes is
> abnormally low for a peak-summer afternoon — the model recognized a dip that
> history says won't last, something no amount of staring at the current
> number reveals.

### Proof it works: walk-forward backtesting

We never grade the model on data it trained on, and we never split randomly
(that leaks the future into the past on a time series). Instead we
**walk forward**: train on months 1–4, test on the *next* 6 weeks; slide
forward; repeat. The yardstick is **persistence** — the strategy of "just
assume the posted wait stays what it is," which is exactly what the current
system implicitly does.

Results across a full year of Disney California Adventure data (5 folds,
~113k test predictions per fold):

| Looking ahead | Model error (MAE) | "Posted stays the same" error | Improvement |
|---|---|---|---|
| 30 min | 11.3 min | 11.8 min | +4% (a wash) |
| 60 min | 13.2 min | 15.5 min | **+15%** |
| 2 hours | 14.3 min | 18.9 min | **+24%** |
| 4 hours | 15.6 min | 22.3 min | **+29%** |

And on just ~8 weeks of our own live Disneyland collection (all 11 tracked
rides, including four — Rise of the Resistance, Tiana's, Runaway Railway,
Smugglers Run — that **no public dataset covers**):

| Looking ahead | Improvement vs "posted stays the same" |
|---|---|
| 2 hours | **+11%** (positive in every test fold) |
| 4 hours | **+26%** (positive in every test fold) |

**The honest read:** at 30 minutes out, the current posted number is already a
near-optimal predictor — we don't claim to beat it there, we just show it. The
model's edge starts at ~1 hour and **grows with horizon**, because posted
numbers go stale and the model doesn't. That's precisely the planning use case
("should we ride now or after the parade?") where the current system offers
nothing at all.

### Where you see it in the app

The **"Predicted wait ahead"** panel on each ride's detail page — a forward
curve for the next few hours, served from the `ride_prediction` table that a
batch job refreshes every ~15 minutes.

---

## 3. Method: trend analysis ("How the line is moving") ✅ *implemented*

**The question it answers:** *"Is this line getting better or worse right now?"*

The simplest method in the project, and deliberately so: we compute the
**slope of the posted wait over the recent window** — is it rising, falling,
or flat, and by how much per hour — and summarize it in words ("Right around
today's average pace," "~20% quieter than earlier"). The 60-minute trend is
also a *feature* fed into the prediction model above, so a ride that's actively
climbing gets a higher forecast than one that's flat at the same posted value.

**Why it beats the current system:** a raw history chart makes *you* do the
trend analysis with your eyeballs. The app does the calculus and states the
conclusion.

---

## 4. Method: "busier / quieter than usual" ✅ *prototyped, wiring planned*

**The question it answers:** *"Is 40 minutes a lot… for this ride, at this
time, on a Tuesday?"*

### How it works

For every (ride, day-type, time-of-day) cell we compute the **typical** wait
and its normal range (25th–75th percentile) from history — a *climatology*,
like a weather almanac. Then the verdict is a three-way comparison:

- live wait **above** the normal range → **"Busier than usual"**
- live wait **below** it → **"Quieter than usual"**
- inside it → *"about typical"*

### A real example (live run, Tuesday 7:44pm)

| Ride | Live | Typical range | Verdict |
|---|---|---|---|
| Space Mountain | 40 | 47–60–78 | **Quieter than usual** (−20 vs typical) |
| Indiana Jones | 20 | 40–45–58 | **Quieter than usual** (−25) |
| Matterhorn | 30 | 25–34–41 | about typical |
| Pirates | 25 | 15–15–19 | "busier" — but see below |

**Key subtlety we learned the hard way:** the "today's average" stat the app
already shows is misleading — it blends a quiet morning with a busy evening, so
"above today's average" mostly just means "it's afternoon." The climatology
compares against *this time slot on this kind of day*, which is the comparison
a human actually means.

**A second subtlety:** that Pirates verdict is built on a razor-thin data cell
(the ride was down for refurbishment during much of our collection), so the
planned rollout includes a **minimum-sample gate** — no badge unless the cell
has enough history to be trustworthy.

**Fun fact from the backtest:** this climatology is *terrible* as a
forecaster — it loses to "posted stays the same" at every horizon, because it
ignores the live number entirely. We keep it for exactly one job it's uniquely
good at: defining "usual." Right tool, right question.

---

## 5. Method: crowd-measured actual waits 🔧 *backend built, awaiting the mobile sensing layer*

**The question it answers:** *"What's the line actually like, not what the
sign says?"*

This is the project's long-game differentiator. The mobile app (in
development) passively detects when an opted-in user is standing in a queue —
GPS geofence says "near the line," motion classification says "stop-and-go
shuffle," a vibration signature says "you boarded" — and uploads just the
resulting measurement (entered 2:05, boarded 2:38 → **33 real minutes**). No
coordinates ever leave the phone.

The server side is **already built and unit-tested**: ingestion with
plausibility checks and per-device rate limits (8/hour — you physically can't
ride more than ~7 times an hour), then robust aggregation (confidence gating →
outlier rejection via median absolute deviation → percentiles, never means, so
one bad reading can't skew a bucket). The UI already renders "Actual ~28m ·
shorter than posted" chips wherever data exists.

**What it unlocks (planned, design §9.4):**

- **The bias surface** — learning *how much* each ride pads its posted number
  by time of day. Padding changes slowly, so even sparse crowd data
  calibrates it; the dense posted feed then delivers corrected numbers to
  everyone in real time. *Sparse GPS calibrates; dense posted delivers.*
- **"Artificially high right now"** — a flag when the posted number spikes
  above the normal padding band. (Until GPS data exists, we honestly label the
  §4 signal as "busier than usual," *not* "inflated" — we can't distinguish a
  real crowd from padding without measured actuals.)
- **"Dropping soon"** — measured throughput leads the posted sign by 5–15
  minutes. When our measured wait falls faster than the sign updates, we can
  tell you *before* the sign does. Same signal detects breakdowns early.

---

## 6. Method roadmap at a glance

| Method | Status | Beats the current system by… |
|---|---|---|
| Two-stage GBM forecast (P25/P50/P75) | ✅ Implemented, backtested, in UI | Seeing 1–4 hours ahead (+15–29% vs assuming the sign) |
| Trend analysis | ✅ Implemented | Doing the eyeball-math for you |
| Crowd index (0–10 day score) | ✅ Implemented (feeds the model; not yet shown to users) | One glanceable "how bad is today" |
| Busier/quieter than usual | ✅ Prototyped; badge wiring next | Context the sign never gives |
| Crowd-measured actuals | 🔧 Backend done; mobile sensing is the current milestone | Truth vs. the padded sign |
| Bias correction + "inflated" flag | 📋 Planned (needs measured data) | Calling out padding specifically |
| "Dropping soon" | 📋 Planned (needs measured data) | Beating the sign by 5–15 min |
| Deep learning (LSTMs etc.) | ❌ Deliberately deferred | Would *underperform* trees at our data size |

---

## 7. The competition, and what they charge

| Competitor | What they offer | Price | Where we differ |
|---|---|---|---|
| **Disney's official app** | Posted waits + their own ML forecast (the same `forecast` feed we collect) | Free | It's the padded sign plus an unaudited forecast. No actual-vs-posted, no "busier than usual," and obviously no incentive to flag their own padding. |
| **[TouringPlans](https://touringplans.com/)** ([pricing](https://touringplans.com/blog/upcoming-touringplans-subscription-price-increase-2/)) | The gold standard in predictions: 1–365-day forecasts, intraday re-forecasting, optimized touring plans, Lines app. Their estimate beats the posted wait [61% of the time at Disneyland](https://touringplans.com/blog/how-accurate-are-our-wait-time-estimates-theres-a-spreadsheet-of-course/). | **$9.97/yr** (Disneyland) · $24.97/yr (WDW) | The benchmark to respect. Their edge is 20+ years of data; ours is (a) free, (b) quantile ranges instead of point guesses, and (c) the passive-sensing roadmap they don't have — their actuals come from users manually timing lines. |
| **[Thrill Data](https://www.thrill-data.com/)** | Rich historical charts, crowd calendars, data downloads | Free to browse; **~$73/yr** (Thrill Data Plus) for downloads/alerts | Analytics, not forecasting — great rearview mirror, no windshield. We used their pricing as the benchmark for "what recent DL data costs" ($73/yr) vs. our own collection (free). |
| **[Queue-Times.com](https://queue-times.com/)** | Live + historical posted waits, simple stats, free API | Free | Data mirror, not a model. No predictions, no actuals. |
| **Crowd calendars** (various blogs) | "This day will be a 6/10" | Free–$20/yr | Day-granularity only. Our crowd index does this *and* feeds an hour-granularity model. |

**The positioning in one sentence:** TouringPlans charges ~$10/year for
point-estimate forecasts built on manually-timed actuals; we aim to give
range-based forecasts free, and — once the sensing layer ships — actuals that
are measured *passively and continuously* instead of by volunteers with
stopwatches, which is the data advantage none of them can cheaply replicate.

**Cost side of the ledger:** the entire prediction pipeline runs inside
Cloud Run's free tier — ≈ **$0.20–0.40/month** incremental (details in the
[ops plan](prediction-model-ops-plan.md)). TouringPlans' subscription funds a
staff of statisticians; our marginal cost per forecast is effectively zero.

---

## 8. Principles that keep us honest

These recur through every method above and are worth stating once:

1. **Always beat a baseline, or don't ship.** Every model must outperform
   "just assume the posted wait" on walk-forward backtests. Where it doesn't
   (30-minute horizon), we say so and show the live number instead.
2. **Temporal splits only.** Random train/test splits on time series flatter
   the model by letting it peek at the future. We only ever test on data from
   *after* the training window.
3. **Ranges over points.** Every forecast carries a P25–P75 band. When the
   band is wide, the honest answer is "we're not sure," and the UI should say
   so.
4. **Robust statistics for crowd data.** Percentiles and MAD outlier
   rejection, never means — one troll or one GPS glitch must not move a
   number.
5. **Right tool per question.** The GBM forecasts; the climatology defines
   "usual"; the trend slope reads the moment. Each lost to the others when
   tried outside its lane — we tested.
