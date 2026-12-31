# Robust Testing Plan

Status: Proposal (revised)
Owner: Kelton
Last updated: 2026-07-08

> Revision note (2026-07-08): updated to reflect what already shipped on the
> `prediction-model` branch — Vitest is now adopted in `packages/shared` with
> real sensing tests, a full Python `ml/` prediction stack landed with no tests,
> and new Go prediction/observation surfaces exist. Phases reordered accordingly.

---

## 1. Current state

| Area | Stack | Tests today | CI coverage |
|---|---|---|---|
| Web app (`src/`) | Next.js 15, React 19, TS | **None** — no runner wired up here | Lint + `next build` only |
| Shared package (`packages/shared/`) | TS types + API client + **sensing** | **Partial** — Vitest suites for `sensing/state-machine` and `sensing/upload-queue`; nothing for `api-client` or `types` | **Not in CI** |
| Mobile app (`apps/mobile/`) | Expo / React Native 0.86 | **None** | Not in CI |
| Go services (`go-services/`) | Go 1.23, testify, testcontainers | Good on older surfaces; **gaps** on new `ride_prediction` / `queue_observation` repos and `/observations` | `go test ./...` in `ci-cd.yml` |
| ML (`ml/`) | Python 3.13, LightGBM, pandas | **None** — features/train/predict/backtest/live all untested | **Not in CI** |

What changed the shape of this plan since the first draft:

- **Vitest is already the chosen TS runner.** `packages/shared` has `"test": "vitest run"`
  and two well-built fixture-trace suites (`state-machine.test.ts`, `upload-queue.test.ts`).
  So "pick a runner / set up Vitest" is **done** — the open work is (a) a **root Vitest
  workspace** so `src/`, `packages/shared`, and mobile pure-logic run from one command, and
  (b) **wiring it into `ci-cd.yml`**, which currently runs none of it.
- **The prediction model is real code now, not a design doc.** `ml/` contains
  `features.py`, `train.py`, `predict.py`, `backtest.py`, `live_data.py`, `trainer.py`,
  `model.py` — a LightGBM quantile-GBM pipeline that already upserts into `ride_prediction`
  and is served end-to-end. **None of it is tested.** This is now the single largest untested
  surface and gets its own phase near the top, not the bottom.
- **New Go surfaces need coverage**: `ride_prediction_repository.go` (89 lines, no test),
  `queue_observation_repository.go`, and the `/observations` endpoint with per-device rate
  limiting. `wait-times-api/handlers_test.go` got some prediction-serving coverage; the repos
  did not.
- **Uncommitted logic in `wait-format.ts`** (both web and mobile copies): a new `bestWindow()`
  windowed-scoring function and a status-aware `numericValues()` that excludes closed-ride
  `0`s. Pure, subtle, and a prime unit-test target — cover it before it's committed.
- **Duplicated logic still exists** across `src/lib/` and `apps/mobile/src/`
  (`trend-calculator`, `wait-format`, `utils`) — but `packages/shared` is now a proven home
  for shared, tested TS (sensing lives there). Consolidation is lower-risk than before.

## 2. Goals and principles

1. **Test the logic, not the framework.** Pure functions and API/model behavior first; no
   snapshot tests of Radix UI.
2. **One suite per behavior.** Move duplicated web/mobile logic into `packages/shared` (the
   pattern already established by `sensing/`) so a fix can't miss one copy.
3. **Fast tests gate every PR; slow tests run where they earn it.** Unit + route + Go-unit on
   every push; testcontainers integration, Python model tests, and E2E on PRs to master.
4. **No coverage theater.** Thresholds only where coverage means something: `src/lib`,
   `packages/shared`, `go-services/shared`, `ml/` core modules. None on UI components.

## 3. Tooling decisions

- **TypeScript runner: Vitest — already adopted.** Promote it from the single
  `packages/shared` project to a **root workspace** (`vitest.workspace.ts`) with projects for
  `packages/shared`, `src` (jsdom env, `vite-tsconfig-paths` for the `@/` alias), and mobile
  pure-logic. Add root `test` / `test:watch` / `test:coverage` scripts.
- **Component/hook testing: @testing-library/react + jsdom.**
- **Network mocking: MSW** for hook tests; for the route handler, invoke the exported `GET`
  directly with a mocked `fetch` (simpler, preferred).
- **Python: pytest + a small fixture set.** Add `ml/requirements-dev.txt` (pytest,
  pytest-cov). Lean on `predict.py --dry-run` (needs no DB) and pure functions in
  `features.py`.
- **E2E: Playwright** against `next dev` with a stubbed upstream. Keep it to 5–10 journeys.
- **Go: keep testify + testcontainers.** Add `-race` + coverage; split unit from integration.

## 4. Phases

### Phase 1 — Root Vitest workspace + `src/lib` unit tests + CI wiring (highest value)

The runner exists; make it cover the web app and actually run in CI.

1. Add `vitest.workspace.ts` at the root with the `packages/shared` project plus a new `src`
   project. Root `npm test` runs everything.
2. Write `src/lib` unit tests:
   - **`wait-format.ts`** (cover the *uncommitted* change first): `bestWindow()` picks the
     quietest sustained ~30-min window, not a lone glitchy `0`; a single-sample window only
     wins as a last resort (sparse fallback); `numericValues()` drops closed-ride `0`s
     (`status` not operating) but keeps a genuine operating walk-on `0`, and trusts legacy
     rows with no `status`; `measuredMeta` / `rideStats` output tables.
   - **`trend-calculator.ts`**: empty/single → `[]`; consecutive deltas; pre-8 AM-Pacific
     filtering; `null` waits (closed) skip the pair without breaking the chain; **filter-then-
     pair**: a filtered early entry must not create a bogus trend spanning the gap; string vs
     `Date` timestamps.
   - **`utils.ts` / `getPacificHour`**: PST/PDT boundary (both DST transition days
     explicitly); "hour 24 → 0" midnight normalization; exactly 8:00 AM Pacific boundary.
   - **`ttl-cache.ts`** (`vi.useFakeTimers`): get before/after expiry; `set` resets expiry;
     periodic cleanup; **`destroy()` detaches the per-instance `exit`/`SIGINT`/`SIGTERM`
     listeners** (assert `process.listenerCount` returns to baseline — a leak is plausible);
     `stats()` shape.
   - **`fetch-with-retry.ts`** (mock `fetch`, fake timers): success first try; retry 502/503
     then succeed; no retry on 400; `Retry-After` in seconds and HTTP-date; backoff caps at
     `maxDelayMs`; timeout aborts an attempt; socket-closure → synthetic 499; `RetryError`
     carries `attempts` / `lastResponse`.
3. **Wire `vitest run` into `ci-cd.yml`** before `next build`. This is the biggest single gap:
   the sensing suites already exist but nothing runs them on CI today.

Definition of done: `npm test` green locally and in CI, including the existing sensing suites.

### Phase 2 — API route tests

Test `src/app/api/ride-wait-times/route.ts` by importing `GET` and calling it with constructed
`NextRequest`s, mocking global `fetch`:

- Missing `WAIT_TIMES_API_URL` → 500 config error.
- Upstream 200 → `_cachedAt`, `_fromCache: false`, correct `Cache-Control`.
- Second call within TTL → served from memory (`_cacheSource: 'memory'`, upstream fetched
  once). Module-level cache state needs `vi.resetModules()` + dynamic import per test.
- Cache key includes `ride_id` + `window_hours` — distinct params don't share entries.
- Upstream 405 → POST fallback with `cache: 'no-store'` and a fresh timeout budget.
- AbortError → 504; "fetch" network error → 502; other → 500.
- Rate limit: 61st request from one IP → 429 with `Retry-After`; IPs independent; window reset
  restores service; `x-forwarded-for` first-hop parse.
- `?stats=true` returns cache stats without hitting upstream; `api/health` shape.

### Phase 3 — Python ML model tests (new; high priority — largest untested surface)

The prediction pipeline is served to users and has zero tests. Add pytest under `ml/tests/`:

- **`features.py` pure functions**: cyclical time-of-day / day-of-year encodings; `is_holiday`
  on known CA holidays; **`is_school_break`** across each window boundary — note the spring
  branch `m == 3 and 25 <= day or m == 4 and day <= 15` relies on Python operator precedence;
  a test pinning intended behavior (and catching an off-by-one) is exactly the point. Grid /
  open-window bracketing (`OPEN_HOUR`/`CLOSE_HOUR`) drops before-open zeros.
- **`predict.py --dry-run`**: runs with no DB and prints intended upserts. Drive it with a
  fixed small posted-wait frame + the checked-in `artifacts/` bundle and assert the forecast
  rows (horizons, quantile ordering p25 ≤ p50 ≤ p75, `inflated_flag=false` / `drop_soon=0` as
  documented Phase-0 placeholders).
- **`backtest.py`**: replay a tiny golden window and assert the report schema + that MAE/bias
  are finite and within a sane band; guard against silent all-zero predictions.
- **Determinism**: same input + same artifact bundle → identical output (seeded).
- CI: a `python-ml` job (`pip install -r requirements.txt -r requirements-dev.txt` →
  `pytest`), PRs to master. Keep golden fixtures tiny and committed under `ml/tests/fixtures/`.

### Phase 4 — Go service hardening (new surfaces first)

- Add `-race -coverprofile` to CI `go test`; publish coverage.
- Split runs: `go test -short ./...` every push; testcontainers integration as a distinct step.
- **Fill the new gaps**: `ride_prediction_repository.go` and `queue_observation_repository.go`
  (integration tests mirroring `ride_data_history_repository_integration_test.go`); the
  `/observations` handler incl. **per-device rate limiting** (limit boundary, per-device
  isolation, window reset); prediction join/serving edge cases in `wait-times-api/handlers.go`
  (missing prediction row, stale prediction).
- **Contract test**: a recorded themeparks.wiki response fixture decoded through the
  collector's types, so upstream schema drift fails loudly instead of storing zeros.

### Phase 5 — Consolidate shared logic, then hooks & thin component slice

1. **Move duplicated modules** (`trend-calculator`, `wait-format`, shared `utils`) into
   `packages/shared/src` — the home `sensing/` already established — with both apps importing
   `@line-magic/shared`. Phase 1 tests move with them (not duplicated). Behavior is locked by
   Phase 1, so the refactor is safe.
2. **Hooks** (jsdom + `renderHook`): `use-wait-times-data` (loading/error/refresh vs MSW);
   `use-favorites` + `use-local-storage` (persistence, corrupt-JSON recovery, SSR-safety when
   `window` absent); `use-filtered-ride-history` (window edges); `use-refresh` (fake timers).
3. **Components, thin slice**: ride card renders posted vs crowd-measured wait and the new
   prediction row; trend arrow direction from fixtures; error/empty states. No pixel assertions.

### Phase 6 — E2E smoke suite (Playwright)

Five journeys, PRs to master, stubbed upstream: home list renders; ride detail chart +
prediction; favorites persist across reload; upstream-down error state (not blank); health /
`?stats=true` deploy smoke. Keep it small — anything assertable lower stays lower.

### Phase 7 — Prediction-model quality gates (grows with the model)

Beyond Phase 3's correctness tests, add quality tracking as the model matures:

- **Golden datasets**: exported ride-history windows in `ml/tests/fixtures/` with hand-verified
  expected rollups/forecasts; replay on every model change.
- **Property-based tests** (Go `rapid` for rollups; Python `hypothesis` for feature encodings):
  rollup never exceeds max observation, order-insensitive, associative.
- **Backtest score gate**: track MAE/bias in CI output — informational first, a regression gate
  once the metric stabilizes.
- **Queue-observation pipeline**: simulated entry/exit event streams with known ground-truth
  waits, covering abandoned queues, re-rides, and cross-device clock skew. (The TS `sensing/`
  reducer is already tested this way; extend to the server-side aggregation.)

## 5. CI integration (target state of `ci-cd.yml`)

```
jobs:
  ts-checks:      npm ci → lint → tsc --noEmit (root + packages/shared + apps/mobile)
                  → vitest run --coverage   # includes existing sensing suites (currently unrun in CI)
  next-build:     needs ts-checks → npm run build
  go-unit:        go vet → go test -short -race ./...
  go-integration: go test -run Integration ./...   # testcontainers
  python-ml:      pip install -r ml/requirements.txt -r ml/requirements-dev.txt → pytest ml/
  e2e:            needs next-build, PRs to master only → playwright test
```

Coverage thresholds (enforced, start modest, ratchet): `packages/shared` + `src/lib` 80% lines,
`src/app/api` 70%, Go `shared/` 75%, `ml/` core (`features`, `predict`) 70%. None on UI.

## 6. Explicit non-goals

- No snapshot tests of styled components (Radix/Tailwind churn = noise).
- No mobile simulator/device tests yet — pure logic is covered via `packages/shared`. Revisit
  when native background geofencing lands (it needs device testing regardless).
- No retraining/accuracy SLA in CI yet — model *correctness* (Phase 3) now; model *quality*
  gates (Phase 7) once the metric stabilizes.
- No load testing of the proxy; the in-memory rate limiter is explicitly best-effort.

## 7. Suggested order of execution

| Step | Scope | Est. effort |
|---|---|---|
| 1 | Root Vitest workspace + `src/lib` tests + **CI wiring for existing + new TS tests** | 1 day |
| 2 | API route tests | 0.5–1 day |
| 3 | Python ML tests (features + `--dry-run` + backtest) + `python-ml` CI job | 1–1.5 days |
| 4 | Go hardening (new prediction/observation repos + `/observations`) | 1 day |
| 5 | Shared-package consolidation + hook tests | 1–2 days |
| 6 | Playwright smoke | 1 day |
| 7 | Prediction quality gates | grows with the model |

Steps 1–4 deliver most of the risk reduction and target exactly the code that shipped without
tests (the TS sensing suites are written but unrun in CI; the ML stack and new Go repos are
untested). Step 1's CI wiring is the cheapest high-impact fix — the tests exist, nothing runs
them.
