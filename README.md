# Disneyland Line Predictor — "Line Magic"

Live wait times for Disneyland Park and Disney California Adventure, with the
context that makes a number useful: what's **usual** for that ride at this hour,
and where the line is **heading** over the next few hours.

The web UI is branded **Line Magic**, a fictional park, on top of the real data.

## What it does

- **Live waits** for every tracked attraction, refreshed every minute, with an
  explicit "data delayed" state when the feed falls behind — an old snapshot is
  never shown as live.
- **Is that normal?** Each wait is compared with that ride's usual wait for the
  same half-hour and kind of day (Mon–Thu vs Fri–Sun) over the last four weeks:
  "15 min under usual".
- **What's ahead.** A forecast for the next four hours with a likely range, and
  one plain answer — *go now*, *better later (around 8:30 PM)*, or *no better
  window ahead*.
- **A usual day.** Per-ride quietest and busiest times and operating window,
  for planning before you arrive — shown even while the ride is closed.
- **Statuses that mean something**: open, temporarily down, closed,
  refurbishment.
- **Saved rides**, search, park / open-now filters and four sort orders, all
  kept in the URL so they survive a back-navigation and can be shared.
- Day and night themes, visible keyboard focus throughout, responsive down to
  phone widths.

## Architecture

| Part | Stack | Where |
|---|---|---|
| Web app | Next.js 15 (App Router), React 19, TypeScript, Tailwind 4, Recharts | `src/` |
| Mobile app | Expo / React Native | `apps/mobile/` |
| Shared types + sensing | TypeScript | `packages/shared/` |
| Collector + API | Go (two Cloud Run services) | `go-services/` |
| Prediction model | Python, LightGBM | `ml/` |
| Database | PostgreSQL (Prisma migrations) | `prisma/` |

The web app never talks to the database. It reads the Go **wait-times API**
through two small server routes that add caching, validation and rate limiting:

| Route | Purpose |
|---|---|
| `GET /api/ride-wait-times[?ride_id=…][&window_hours=…]` | Live waits + recent history (60 s server cache; the last good snapshot stands in for up to 15 min if the upstream fails) |
| `GET /api/typical[?ride_id=…]` | Usual-wait profiles built from four weeks of history (once per ride per park day) |
| `GET /api/health` | Liveness; with `HEALTH_CHECK_APIS=true`, also whether live data loads |

Errors are always `{ "error": "…" }` with a matching status, and are never cached.

Where things live in `src/`:

| Path | What |
|---|---|
| `app/` | Pages, API routes, and metadata files (`sitemap.ts`, `robots.ts`, `manifest.ts`, `opengraph-image.tsx`, icons) |
| `components/` | UI; `ui/chart.tsx` is the one shadcn primitive in use |
| `hooks/` | Client state: live polling, usual-wait profiles, saved rides |
| `lib/wait-times-server.ts`, `lib/typical-server.ts` | Server-side data access and caching |
| `lib/typical.ts`, `lib/ride-list.ts`, `lib/wait-format.ts` | Pure logic behind what the pages say |
| `lib/site.ts`, `lib/security-headers.ts` | Site identity and URL; response headers and CSP |
| `middleware.ts` | CORS allowlist for `/api/*` |

### Forecasts

The detail page prefers the trained model's forecast (`groupedPredictions`,
written by the `ml/` batch job). When that isn't being served, it falls back to
a **pattern forecast** (`src/lib/typical.ts`): the ride's usual curve, shifted
by how today has been running (its offset from usual, averaged over the last
hour or so of readings rather than taken from one noisy posted number), with
that offset fading slowly over the following hours. The same forecast drives
the "Go now" / "Shorter around 8:30 PM" hints on ride cards and the home page.

Nothing forecasts in the UI unless it beats persistence ("the posted wait stays
what it is") out of sample. The pattern forecast's walk-forward backtest:

```bash
npm run backtest:usual
```

Last run (17 rides, 42 test days, 28-day profiles):

| Looking ahead | Average miss | Persistence | Improvement |
|---|---|---|---|
| 30 min | 7.5 min | 8.1 min | +7 % |
| 1 h | 8.0 min | 9.3 min | +14 % |
| 2 h | 8.7 min | 10.9 min | +20 % |
| 4 h | 9.6 min | 13.4 min | +29 % |

It won 6–7 of the 7 test weeks at every horizon, and the shaded 50 % band held
49–51 % of outcomes. The advice is graded too: "Go now" was followed by a
longer line 75 % of the time (a shorter one 7 %), and "Better later" by a
shorter line 87 % of the time (a longer one 6 %). The script exits non-zero if
any horizon stops beating persistence or either kind of advice holds less than
65 % of the time. See `docs/prediction-methods-explainer.md` for the
model itself.

## Quick start (web)

Requires Node.js 20+.

```bash
npm install
npm run dev        # http://localhost:3000
```

No `.env` is needed: the app defaults to the deployed wait-times API. To point
it elsewhere, create `.env.local`:

```env
WAIT_TIMES_API_URL="http://localhost:8080"
```

Every setting is optional and described in `.env.example`:

| Variable | Purpose | Default |
|---|---|---|
| `WAIT_TIMES_API_URL` | Go wait-times API | the deployed service |
| `SITE_URL` | Public address, for canonical links, the sitemap and share images | Vercel's production domain, when on Vercel |
| `ALLOWED_ORIGINS` | Other origins that may call `/api/*` | none in production |
| `TRUSTED_PROXY_HOPS` | Proxies in front of the app, for rate limiting | `1` |
| `HEALTH_CHECK_APIS` | Make `/api/health` check live data | off |

### Full stack (Go services + PostgreSQL)

Requires Docker, and Go 1.23+ for working on the services directly.

```bash
npm run setup      # install, prisma generate, docker compose up, migrate
```

This starts the Next.js app (3000), the wait-times API (8080), the live-data
collector (8081) and PostgreSQL. `DATABASE_URL` is needed only for these.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` / `build` / `start` | Next.js dev server / production build / serve |
| `npm test` | Vitest: web (`src/`) and `packages/shared` suites |
| `npm run lint` / `typecheck` | ESLint / TypeScript (web app, then `scripts/`) |
| `npm run backtest:usual` | Walk-forward backtest of the pattern forecast |
| `npm run prisma:migrate` / `prisma:studio` | Database migrations / browser |
| `npm run docker:up` / `docker:down` / `docker:logs` | Local service stack |

Go services: `cd go-services && go test ./...`. Mobile: see `apps/mobile/README.md`.

## Upstream API

| Service | Endpoint | Purpose |
|---|---|---|
| wait-times-api (8080) | `GET /wait-times` | Live waits, atlas, history, predictions |
| | `GET /health` | Health check |
| live-data-collector (8081) | `POST /collect` | Trigger a collection run |
| | `GET /health` | Health check |

## Deployment

- **Web**: Vercel, or the standalone Docker image (`Dockerfile.production`).
  Outside Vercel, set `SITE_URL` as a build argument and at run time; without it
  the site works but publishes no canonical links and an empty sitemap.
- **Go services**: Google Cloud Run
- **Database**: Cloud SQL (PostgreSQL)

## Docs

Design notes, the prediction explainer, and the roadmap live in `docs/`.
