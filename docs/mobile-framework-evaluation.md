# Mobile Framework Evaluation — Capacitor vs React Native vs Full Native

Status: Decision report
Owner: Kelton
Last updated: 2026-06-30
Companion to: `docs/crowdsourced-wait-times-design.md`

---

## 1. The decision being made

We are committing to a native mobile app (see the design doc, §1 Platform decision). This report
chooses *how* to build it: **Capacitor**, **React Native**, or **full native (Swift + Kotlin)**.

### The framing that decides everything

The value-generating core of this product is a **background sensing engine** — geofence wake-ups,
high-rate accelerometer capture, OS activity recognition, the stop-and-go state machine, and the
ride-vehicle vibration fingerprint — that must run **while the app is backgrounded and the screen is
locked**.

Critical fact: **JavaScript runtimes (the WebView in Capacitor, the Hermes/JS thread in React Native)
are suspended when the app is backgrounded.** Therefore, in *all three* options, the always-on
sensing logic must live in **native code** (Swift/Kotlin) or in a battle-tested native plugin. None of
the cross-platform options let you run the continuous background engine in JS.

So the real questions are not "which lets me write sensors in JS" (none do, fully). They are:

1. **UI/code reuse** — how much of the existing React/Next.js app survives?
2. **Background-sensing bridge quality** — how reliable and turnkey is the native sensing layer?
3. **Team fit & maintenance** — skills (we are a React/TypeScript + Go shop) and codebase count.

Because the sensing engine is native regardless, the option that minimizes *total* native code while
maximizing *sensing reliability* wins — not the one that superficially reuses the most web code.

---

## 2. What our current code actually is

| Asset | Tech | Portability to mobile |
|---|---|---|
| Frontend UI | Next.js 15 App Router, React 19, TypeScript | App Router + **server components + API routes** do **not** statically export cleanly |
| Styling / components | Tailwind v4, shadcn/ui (Radix) | Web-only DOM primitives |
| Charts | Recharts | Web-only (SVG/DOM) |
| API routes | `src/app/api/*` (e.g. `ride-wait-times`) | Server-side; a mobile app calls the Go `wait-times-api` (or a hosted BFF) directly instead |
| Backend | Go services on Cloud Run | Unaffected — all three options talk to the same HTTP API |

Two consequences regardless of framework choice:

- The mobile app calls the **Go `wait-times-api` directly** (or a small hosted BFF). The Next.js
  server (API routes / server components) is **not** bundled into the device app.
- Recharts and shadcn/Radix are **web-only**; only a WebView-based approach (Capacitor) renders them
  on device unchanged.

---

## 3. Option A — Capacitor

**What it is:** wraps a web bundle in a native WebView shell; native capabilities reached via plugins
over a JS bridge. The UI *is* the web app.

| Dimension | Assessment |
|---|---|
| UI / code reuse | **Highest in principle** — renders our React UI, Recharts, shadcn unchanged… |
| …but | …only if we produce a **static SPA bundle**. Next.js App Router with server components + API routes does **not** `output: export` cleanly; we'd refactor to a static-exportable build and move API logic to the Go services. Real work, not free. |
| Background sensing | The WebView is suspended in background. Background geolocation works **only** via native plugins (e.g. commercial `@transistorsoft/capacitor-background-geolocation`, or the lighter `@capacitor-community/background-geolocation`). |
| Custom sensing (DSP, activity recognition, vibration fingerprint) | Must be written as **custom native Capacitor plugins** in Swift/Kotlin. Capacitor's continuous-native-processing story is the **least mature** of the three. |
| Battery control | Indirect (through plugins); least fine-grained. |
| Team fit | Best for web devs *for the UI*; but the hard part (native plugins) still needs native skills. |
| Net | Great for a UI-heavy app with light native needs. **Mismatched to a sensing-first product** — you inherit WebView background limits *and* still write the hard native code yourself. |

**Verdict:** maximizes web reuse, but reuse is the wrong thing to optimize here. You'd carry a
WebView that can't do the background work, plus bespoke native plugins for the part that matters, plus
a Next.js static-export refactor. Worst-of-both for *this* use case.

---

## 4. Option B — React Native (Expo)

**What it is:** native UI rendered through native components; app logic in TypeScript on the Hermes
engine. Expo provides the toolchain, config plugins, and (via the Expo Modules API) first-class
**custom native modules** without "ejecting."

| Dimension | Assessment |
|---|---|
| UI / code reuse | **Skills transfer, not literal code.** React mental model (components, hooks, TS) carries over. But web DOM/Tailwind/shadcn/Recharts do **not** — rebuild UI with RN primitives (NativeWind for Tailwind-like styling; Victory Native / react-native-skia for charts). Our UI is relatively simple (a wait viewer + charts + filters), so this rebuild is bounded. |
| Background sensing | **Best turnkey ecosystem.** `@transistorsoft/react-native-background-geolocation` is the gold standard — handles iOS region monitoring, significant-location-change, motion-activity, and keeps the app alive in background. This single dependency de-risks the make-or-break requirement. |
| Custom sensing (DSP, vibration fingerprint, activity recognition) | Write thin **native modules** (Expo Modules API, Swift/Kotlin) for the hot paths; orchestrate from TS. You write native **only where it matters**, not for the whole app. |
| Battery control | Good — the background-geolocation lib is purpose-built for battery-aware geofence/motion tiering, matching our Tier 1/2/3 design. |
| Team fit | Strong for a React/TS team; one codebase for iOS + Android. |
| Net | The pragmatic middle: best off-the-shelf background-sensing, single React/TS codebase, native only for DSP. |

**Verdict:** aligns with the framing in §1 — minimizes total native code while maximizing sensing
reliability, on a stack our team already thinks in.

---

## 5. Option C — Full native (Swift + Kotlin)

**What it is:** two separate native codebases. iOS in Swift (SwiftUI/UIKit), Android in Kotlin
(Compose/Views).

| Dimension | Assessment |
|---|---|
| UI / code reuse | **None.** No React reuse; two UIs built twice. |
| Background sensing | **The ceiling.** Direct CoreLocation (region monitoring, significant-change), Core Motion (`CMMotionActivityManager`, high-rate `CMMotionManager`), background modes; Android FusedLocation + ActivityRecognition + SensorManager. No bridge overhead. |
| Custom sensing / DSP | Best — Apple **Accelerate/vDSP** for FFT, native threading; tightest control of the always-on engine. |
| Battery control | **Best** — finest-grained control, which directly serves our "maximize accuracy + battery" goal. |
| Team fit | **Weakest** — we're React/TS + Go; this needs sustained Swift *and* Kotlin expertise and doubles maintenance. |
| Net | Highest accuracy/battery ceiling, highest cost and skills gap, slowest to ship, throws away the React UI. |

**Verdict:** the accuracy/battery ceiling, but overkill for the (simple) UI and a heavy lift for a
small React/Go team to build and maintain two codebases.

---

## 6. Comparison matrix

| Criterion (weight) | Capacitor | React Native | Full native |
|---|---|---|---|
| Background-sensing reliability **(critical)** | ◐ plugin-dependent, WebView-bound | ● best turnkey (transistorsoft) | ● native ceiling |
| Sensing/battery accuracy ceiling **(high)** | ◐ | ● (native modules where needed) | ●● |
| UI/code reuse from current app | ●● (web UI as-is*) | ◐ (React skills, rebuild UI) | ○ (none) |
| Team fit (React/TS + Go) **(high)** | ◐ (UI yes, plugins no) | ● single React/TS codebase | ○ Swift + Kotlin |
| Single codebase | ● | ● | ○ (two) |
| Time-to-MVP | ◐ (Next export refactor + plugins) | ● | ○ |
| Long-term maintenance | ◐ | ● | ○ |
| Next.js compatibility | ○ (needs static export, loses SSR/API routes) | n/a (calls Go API) | n/a (calls Go API) |

`●● best · ● good · ◐ partial · ○ weak`  ·  *web UI reuse is conditional on a static-export refactor

---

## 7. Recommendation

**Build it in React Native (Expo), with `@transistorsoft/react-native-background-geolocation` as the
sensing backbone and thin custom native modules (Expo Modules API) for the DSP-heavy classification.**

Why this fits *our* use case and *our* code:

1. **The make-or-break requirement is background-sensing reliability, and RN has the best turnkey
   solution for it.** The transistorsoft library is purpose-built for exactly our Tier 1/2/3 model
   (geofence wake-ups, motion-activity, battery-aware background). That single dependency removes the
   largest technical risk.
2. **Native is unavoidable for the engine — RN confines it to the smallest surface.** We write native
   only for the vibration fingerprint / FFT / activity-recognition hot paths, not the whole app. Full
   native would make us write *everything* twice; Capacitor would make us write the same hard plugins
   *plus* fight a WebView that can't run the engine.
3. **It matches the team.** One React/TypeScript codebase for both the UI and the JS orchestration
   layer, which is where our skills already are (alongside the Go backend, untouched).
4. **The UI we'd "lose" is the cheap part.** Our current UI is a wait viewer with charts and filters —
   bounded to rebuild in RN (NativeWind + Victory Native). The sensing engine is the expensive part,
   and no option lets us reuse that anyway.
5. **Capacitor's headline advantage doesn't survive contact with our code.** Reusing the Next.js UI
   as-is requires a static-export refactor (losing server components / API routes), and we'd *still*
   write the native sensing plugins — so the reuse benefit is smaller than it looks while the
   background limitation is real.

### When I'd choose differently

- **Full native** if maximizing accuracy and battery becomes the single overriding priority *and* we
  can fund sustained Swift + Kotlin talent. Reasonable variant: **native iOS first** (highest-value
  platform, cleanest sensor APIs) to prove the accuracy ceiling, then Android. Accept two codebases.
- **Capacitor** only if we de-scope to shipping a **thin viewer first** (predictions UI, no real
  sensing) to get to market fast — but that contradicts the "every user is a sensor" goal, so it's a
  stopgap at best.

### Recommended starting stack (if RN)

- **Expo** (development build / EAS) — custom native modules without ejecting.
- **Background/geo/motion:** `@transistorsoft/react-native-background-geolocation` (commercial license;
  budget for it — it's the core dependency).
- **Custom native modules** (Expo Modules API, Swift + Kotlin): accelerometer DSP (FFT/autocorrelation),
  ride-vehicle vibration fingerprint, OS activity recognition glue.
- **UI:** NativeWind (Tailwind-like) + Victory Native / react-native-skia for charts.
- **Integrity/abuse:** Play Integrity + App Attest (per design doc §7.3).
- **Backend:** unchanged — the app calls the Go `wait-times-api` / `/observations` ingest directly.

---

## 8. One-line summary

The sensing engine is native no matter what we pick; React Native gives us the **best off-the-shelf
background-sensing**, the **smallest native surface**, and a **single React/TS codebase** that fits our
team — so it beats Capacitor (WebView can't run the engine; Next.js won't static-export cleanly) and
full native (two codebases, skills gap) for this use case.
