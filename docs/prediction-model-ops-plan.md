# Prediction model — training & serving ops plan

How to train and run the Phase 0 prediction model (`ml/`), in two stages:

1. **Local** — train, backtest, experiment, and (optionally) run the batch
   prediction job by hand against the live DB. For iteration on good hardware.
2. **GCP** — run training + the recurring prediction job as Cloud Run Jobs on
   Cloud Scheduler, reusing the existing infra pattern. Includes costs.

Grounding facts (from `terraform/`): project `theme-park-wait-times-app`,
region `us-west2`, Artifact Registry `wait-times-repo`, Cloud SQL
`wait-times-db` (`db-f1-micro`, Postgres 15), DB URL in Secret Manager secret
`database-connection-string`, and the existing `/collect` Cloud Scheduler →
Cloud Run job that runs under `wait-times-scheduler-sa` via OIDC. The
prediction job slots into that exact pattern.

---

## Stage 1 — Local

### 1.1 One-time setup

```sh
cd ml
python -m venv .venv
.venv/Scripts/pip install -r requirements.txt   # Windows; .venv/bin on *nix
```

LightGBM already uses all physical cores. No GPU needed — at ~120k grid rows
this is seconds-to-a-minute on CPU, and the GPU build only helps at much larger
scale. Good hardware buys **experiment throughput** (Stage 1.4), not faster
production runs.

### 1.2 Train + backtest

```sh
.venv/Scripts/python train.py
```

Writes `ml/artifacts/` (three intraday quantile boosters, the crowd-index
booster, the crowd-index training distribution, `metadata.json`) and prints the
backtest. **Gate on `artifacts/backtest_report.json`:** the model must keep
beating persistence at every horizon and hold P25–P75 coverage near 50% before
any artifact is promoted to GCP. Treat that report as the release check.

### 1.3 Run the prediction job locally (optional)

`predict.py` reads recent `ride_data_history` and upserts into
`ride_prediction`. It's idempotent (upsert on the PK), so running it locally
against the live DB is safe. Two ways to connect:

- **Cloud SQL Auth Proxy (recommended, no public exposure):**
  ```sh
  cloud-sql-proxy theme-park-wait-times-app:us-west2:wait-times-db --port 5432
  # then, pointing at the proxy:
  DATABASE_URL="postgres://app:PASSWORD@127.0.0.1:5432/wait_times" \
    .venv/Scripts/python predict.py
  ```
- **Direct**: set `DATABASE_URL` to the same value as the
  `database-connection-string` secret if it's a public-IP TCP URL.

To dry-run without writing, you can point `DATABASE_URL` at a local Postgres
that has the `ride_prediction` table (from `prisma migrate deploy`).

Optional interim cadence: a **Windows Task Scheduler** task running `predict.py`
every 15 min during park hours is a fine bridge before Stage 2 exists — the job
already guards its own park-hours window.

### 1.4 Where the good hardware pays off — experimentation

None of this is required to ship Phase 0, but it's the highest-value local work
and belongs local, not in GCP:

- **Hyperparameter search** (add Optuna to the venv): sweep `num_leaves`,
  `learning_rate` × `num_boost_round`, `min_data_in_leaf`, feature/bagging
  fractions against the temporal-split backtest. Cheap runs → wide sweeps.
- **Rolling-origin CV**: replace the single 10-week holdout with several
  sequential folds for a stability estimate (never random splits — §9.6).
- **Feature ablations / additions**: quantify each feature's lift; prototype
  the deferred features from §9.3 (weather, days-since-open, park-hours/special
  events) here before wiring any data source.
- **Retrain trigger**: retrain when a materially newer CSV lands or when live
  `ride_data_history` accumulates enough Disneyland Park history to add DL rides
  (currently DCA-only). Monthly is a sensible default cadence otherwise.

---

## Stage 2 — GCP

Package the same `ml/` code as a container and run it two ways: a **training
job** (manual / infrequent) and a **prediction job** (Cloud Scheduler, ~15 min).
Both are **Cloud Run Jobs**, not services — they run to completion and exit,
which is exactly the batch shape here and keeps them off the request-serving
path. Vertex AI is not warranted at this data size (§9 open decision).

### 2.1 Artifacts: where the trained models live

Two options; **start with (A), graduate to (B) if retrain cadence rises:**

- **(A) Bake artifacts into the image.** `train.py` runs at build time (or
  artifacts are committed as a build input); the image ships with
  `ml/artifacts/`. Immutable, trivially reproducible, retrain = rebuild+redeploy.
  Best for monthly-ish retraining.
- **(B) GCS artifact store.** Training job writes
  `gs://<bucket>/models/<version>/`; the prediction job downloads the current
  version at startup. Decouples retrain from redeploy; needed once you retrain
  faster than you want to rebuild images.

Training data: upload `disney_wait_times.csv` to
`gs://<bucket>/training-data/` so new CSVs drop in without an image rebuild
(the training job reads from GCS instead of the repo copy).

### 2.2 Container

One image, two entrypoints (`train.py` / `predict.py`) selected by the job's
command. Base `python:3.13-slim` + `pip install -r ml/requirements.txt`.
Push to the existing Artifact Registry repo:
`us-west2-docker.pkg.dev/theme-park-wait-times-app/wait-times-repo/prediction-job:latest`.

### 2.3 DB connectivity

`predict.py` uses `pg8000`. Reuse the **`database-connection-string`** secret and
attach the Cloud SQL instance to the job:

```sh
gcloud run jobs deploy prediction-job \
  --image=us-west2-docker.pkg.dev/theme-park-wait-times-app/wait-times-repo/prediction-job:latest \
  --region=us-west2 --project=theme-park-wait-times-app \
  --command=python --args=predict.py \
  --service-account=wait-times-cloud-run-sa@theme-park-wait-times-app.iam.gserviceaccount.com \
  --set-secrets=DATABASE_URL=database-connection-string:latest \
  --set-cloudsql-instances=theme-park-wait-times-app:us-west2:wait-times-db \
  --memory=1Gi --cpu=1 --max-retries=2 --task-timeout=120s
```

`--set-cloudsql-instances` mounts the Auth Proxy at
`/cloudsql/<connection-name>`. If the secret is a public-IP TCP URL,
`pg8000.native` connects as-is; to use the socket instead, point `DATABASE_URL`
at `/cloudsql/...` (pg8000 supports `unix_sock`) — a one-line adaptation in
`predict.py`'s `connect()`. The existing Go services already prove the
`cloudsql.client` role on `wait-times-cloud-run-sa` works.

### 2.4 Schedule the prediction job

Mirror the `/collect` scheduler in `terraform/main.tf`. Cloud Scheduler can
trigger a Cloud Run **Job** directly (`run.googleapis.com/.../jobs/...:run`) via
OIDC under the existing `wait-times-scheduler-sa` (grant it `run.invoker` on the
job). Run every 15 min; `predict.py` self-guards park hours so off-hours ticks
are near-instant no-ops. Add a **retry** (`retry_count = 2`) as with `/collect`.

### 2.5 Training job

Same image, `--command=python --args=train.py`, sized larger
(`--cpu=4 --memory=8Gi --task-timeout=900s`), reading the CSV from GCS and
writing artifacts per 2.1. Trigger **manually** (`gcloud run jobs execute
training-job`) or on a monthly Cloud Scheduler tick. Keep training out of the
prediction job so a bad retrain can't take down live predictions — promote a new
model version only after its backtest passes (2.6).

### 2.6 Promotion gate (CI-style)

The training job should **fail non-zero if the backtest regresses** (model MAE
no longer beats persistence at each horizon, or coverage drifts outside a band).
That turns "does the model still work" into an automated gate before a new
version is ever served, and mirrors the §12 Phase 0 exit criterion.

### 2.7 Serving (separate, already-planned work)

Populating `ride_prediction` is only half of Phase 0. `wait-times-api` still
needs to **join `ride_prediction` onto `/wait-times`** (same supplementary,
degrade-gracefully pattern as the rollup join), after which the web + mobile
"predicted wait ahead" panels light up. Tracked in the adoption plan; not part
of this ops plan but the dependency the job feeds.

---

## Costs (GCP incremental)

Everything below is **on top of** the current ~$10–15/mo baseline (dominated by
Cloud SQL). The design doc's rule — cost tracks value, stay sub-baseline until
penetration justifies a tier bump — holds: this adds **well under $1/month**.

| Item | Assumptions | Est. $/mo |
|---|---|---|
| **Prediction job (compute)** | 1 vCPU, 1 GiB, ~30 s/run, every 15 min ×16 park-hours ≈ 64 runs/day ≈ 1,920/mo → ~57.6k vCPU-s + 57.6k GiB-s | **~$0** (under the 240k vCPU-s / 450k GiB-s monthly Cloud Run free tier) |
| **Training job (compute)** | 4 vCPU, 8 GiB, ~5 min, monthly | **~$0.04** (weekly ≈ $0.15) |
| **Artifact Registry** | one ~1–1.5 GiB image | **~$0.15–0.20** |
| **GCS (option B / training data)** | a few MB of models + the ~55 MB CSV | **~$0.00** (well under 5 GB free tier) |
| **Cloud Scheduler** | +1 job (predict); 3 free/mo, already using 1 | **$0** (or $0.10 if a 4th job is added) |
| **Cloud Build** | monthly image rebuild | **~$0** (120 free build-min/day) |
| **Cloud SQL** | +24 tiny upserts + 1 small read per 15-min tick | **$0** — no tier bump; nowhere near `db-f1-micro`'s ceiling |
| **Network egress** | in-region DB traffic | **$0** |
| **Total incremental** | | **≈ $0.20–0.40 / month** |

Notes:
- The prediction workload is **effectively free** — it fits inside Cloud Run's
  monthly free tier with large headroom. Even at 15-min ticks 24/7 (≈2,880
  runs/mo) it stays under the free tier.
- The only non-trivial line is Artifact Registry image storage; delete old image
  tags to keep it flat.
- The number that *would* move cost is a Cloud SQL tier bump, and nothing here
  approaches it. That bump is driven later by GPS-journey volume (design doc
  §11), not by this job.
- If you ever move training to Vertex AI custom jobs instead, expect roughly
  $0.03–0.10 per training run on an `n1-standard-4`-class machine — still
  negligible monthly, but with more setup overhead than a Cloud Run Job for no
  benefit at this scale. Not recommended for Phase 0.

---

## Summary

- **Local:** `pip install -r requirements.txt` → `train.py` (gate on the
  backtest report) → optionally `predict.py` via the Cloud SQL Auth Proxy. Spend
  the good hardware on Optuna sweeps, rolling-origin CV, and feature ablations —
  training itself is cheap.
- **GCP:** one container, two Cloud Run Jobs — a manual/monthly **training job**
  (artifacts baked in or pushed to GCS, promotion gated on the backtest) and a
  15-min **prediction job** on Cloud Scheduler under the existing scheduler SA,
  reusing the `database-connection-string` secret and the Cloud SQL instance.
- **Cost:** ≈ **$0.20–0.40/month** incremental — prediction compute is inside
  the free tier; no Cloud SQL tier bump.
