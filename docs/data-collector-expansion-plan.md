# Data collector expansion: more rides + Walt Disney World parks

## Goal

Expand the live data collector to (1) cover prominent attractions currently
missing from the Disneyland Resort parks, and (2) begin recording wait times for
the four Walt Disney World (WDW) theme parks.

## How collection works today (context)

- The collector (`go-services/live-data-collector-service`) has one job: for each
  requested park ID, `GET https://api.themeparks.wiki/v1/entity/{parkID}/live`,
  keep entries with `entityType == "ATTRACTION"`, then keep only those whose ride
  ID appears in `shared.FilteredAttractions[parkID]`, and store them
  (`ride_data_history`). See `ride_data_history_service.go:FetchAndStoreParkData`.
- The **single source of truth for "which parks/rides do we track"** is
  `go-services/shared/filtered_rides.go` (`ParkNames` + `FilteredAttractions` +
  `IsRideFiltered`).
- Everything downstream reads from that same map:
  - `wait-times-api` builds `attractionAtlas` dynamically from `ParkNames` +
    `IsRideFiltered` over DB records (`handlers.go:258`), so **new parks/rides
    surface in the web + mobile apps automatically once data lands** — no atlas
    code changes needed.
  - Crowdsourced `/observations` and `/rollup` both gate on `IsRideFiltered`
    (`live-data-collector-service/handlers.go:190`), so they start accepting the
    new rides for free.

This means the bulk of the work is data entry of correct themeparks.wiki UUIDs
into one file, plus keeping the park-ID lists that trigger collection in sync.

## What must change

### 1. Discover the real UUIDs (do this first — do not guess)

IDs must exactly match themeparks.wiki entity IDs or the filter silently drops
everything. Enumerate them from the API rather than hand-typing:

- WDW destination + park IDs:
  `GET https://api.themeparks.wiki/v1/destinations` → find "Walt Disney World
  Resort" → its four parks (Magic Kingdom, EPCOT, Hollywood Studios, Animal
  Kingdom) with their UUIDs.
- Per-park attraction IDs + canonical names:
  `GET https://api.themeparks.wiki/v1/entity/{parkID}/children` → filter
  `entityType == "ATTRACTION"`.
- Re-run the DLR + DCA children calls to catch prominent rides we're missing.

Deliverable of this step: a scratch list of `{park → [{name, uuid}]}` verified
against a live `/live` response (confirm each chosen ride actually returns a
`STANDBY`/`queue` payload, not just an entity record).

Candidate prominent attractions to add (final list pinned to discovery output):

- **Magic Kingdom:** Seven Dwarfs Mine Train, Space Mountain, Big Thunder
  Mountain, Splash→Tiana's Bayou Adventure, Peter Pan's Flight, Haunted Mansion,
  Pirates of the Caribbean, Jungle Cruise, TRON Lightcycle / Run, Buzz Lightyear.
- **EPCOT:** Guardians of the Galaxy: Cosmic Rewind, Test Track, Frozen Ever
  After, Remy's Ratatouille Adventure, Soarin', Mission: SPACE, Spaceship Earth.
- **Hollywood Studios:** Rise of the Resistance, Millennium Falcon: Smugglers
  Run, Slinky Dog Dash, Tower of Terror, Rock 'n' Roller Coaster, Mickey &
  Minnie's Runaway Railway, Toy Story Mania.
- **Animal Kingdom:** Avatar Flight of Passage, Na'vi River Journey, Expedition
  Everest, Kilimanjaro Safaris, DINOSAUR.
- **DLR/DCA gaps to audit:** Autopia, Buzz Lightyear Astro Blasters, Alice in
  Wonderland, Peter Pan's Flight (DL); Toy Story Midway Mania, Soarin' Around the
  World, Goofy's Sky School, Pixar Pal-A-Round (DCA).

### 2. `go-services/shared/filtered_rides.go` (core change)

- Add the four WDW parks to `ParkNames`.
- Add a `FilteredAttractions` entry per new park with the discovered rides.
- Append the audited missing DLR/DCA rides to their existing entries.
- Keep the existing naming convention: the `Name` field is only a human label
  for matching-by-ID; matching is purely on `ID`. Do **not** "correct" the
  deliberately altered labels (e.g. the DCA "Gristle River Run" spelling) — see
  the Line Magic rebrand note. New entries can use canonical themeparks names.

### 3. Trigger collection for the new parks (easy to miss)

`defaultParkIDs` is only used when the request body is empty. The production
Cloud Scheduler job sends an **explicit** `parkIds` array, so updating defaults
alone will NOT collect WDW in prod. Update both:

- `go-services/live-data-collector-service/types.go` → `defaultParkIDs` (local
  runs / manual `curl`).
- `terraform/main.tf` → `google_cloud_scheduler_job` body `parkIds` (`main.tf:271`).
  This is the change that actually starts prod collection.

### 4. Downstream cosmetics (optional, non-blocking)

New parks render with a fallback accent hue and their raw park name until we add
metadata. To give them proper colors/labels:

- `src/lib/parks.ts` (web `PARKS`)
- `apps/mobile/src/parks.ts` (mobile `PARKS`)
- `src/lib/constants.ts` `PARKS` (only if that list is consumed for collection;
  verify — it looks like legacy/unused for the Go path).

## Explicitly out of scope (call out as follow-ups)

- **Predictions:** the ML pipeline (`ml/`) is DCA-only and CSV-trained. New rides
  will show live + trend + crowdsourced waits but **no `ride_prediction`** until a
  model is trained for them. Track separately.
- **DB growth:** ~2 parks/17 rides → ~6 parks/~50+ rides is roughly a 3x row rate
  on each collection tick. Almost certainly fine, but note it for Cloud SQL sizing
  / cost.
- **Time zones:** WDW is Eastern, DLR is Pacific. Confirm any prediction/trend
  windowing that assumes a single park timezone before ML work begins (not a
  collector concern, but flag it now).

## Verification

1. Build the Go services (`go build ./...` under `go-services/`).
2. Run the collector locally, POST `/collect` with a body containing one new WDW
   park ID; confirm the response reports rows inserted and that
   `ride_data_history` has rows for the expected ride UUIDs.
3. Hit the wait-times-API and confirm `attractionAtlas` now contains the new
   park with its rides, and `liveWaitTime` has entries for them.
4. Load web + mobile; confirm the new park/rides appear (fallback hue OK until
   step 4 above).
5. Deploy terraform scheduler change; confirm the next scheduled run collects all
   six parks.

## Suggested sequence

1. Discovery (step 1) → pin final ride list.
2. Edit `filtered_rides.go` (step 2).
3. Update `types.go` defaults + local verify (steps 3a, verification 1–3).
4. Update `parks.ts` metadata (step 4).
5. Update terraform scheduler + deploy (step 3b, verification 5).
