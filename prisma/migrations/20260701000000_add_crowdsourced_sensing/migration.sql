-- CreateTable
CREATE TABLE "public"."queue_observation" (
    "id" BIGSERIAL NOT NULL,
    "ride_id" TEXT NOT NULL,
    "park_id" TEXT NOT NULL,
    "queue_entered_at" TIMESTAMP(3) NOT NULL,
    "boarded_at" TIMESTAMP(3) NOT NULL,
    "measured_seconds" INTEGER NOT NULL,
    "confidence" DOUBLE PRECISION NOT NULL,
    "entry_method" TEXT NOT NULL,
    "device_hash" TEXT NOT NULL,
    "app_version" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "queue_observation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."measured_wait_rollup" (
    "ride_id" TEXT NOT NULL,
    "bucket_start" TIMESTAMP(3) NOT NULL,
    "sample_count" INTEGER NOT NULL,
    "wait_p50" INTEGER NOT NULL,
    "wait_p25" INTEGER NOT NULL,
    "wait_p75" INTEGER NOT NULL,
    "mean_confidence" DOUBLE PRECISION NOT NULL,
    "computed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "measured_wait_rollup_pkey" PRIMARY KEY ("ride_id", "bucket_start")
);

-- CreateTable
CREATE TABLE "public"."ride_prediction" (
    "ride_id" TEXT NOT NULL,
    "target_time" TIMESTAMP(3) NOT NULL,
    "horizon_min" INTEGER NOT NULL,
    "predicted_wait" INTEGER NOT NULL,
    "lower_wait" INTEGER NOT NULL,
    "upper_wait" INTEGER NOT NULL,
    "inflated_flag" BOOLEAN NOT NULL,
    "drop_soon_score" DOUBLE PRECISION NOT NULL,
    "model_version" TEXT NOT NULL,
    "computed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ride_prediction_pkey" PRIMARY KEY ("ride_id", "target_time", "horizon_min")
);

-- CreateIndex
CREATE INDEX "queue_observation_ride_id_boarded_at_idx" ON "public"."queue_observation"("ride_id", "boarded_at");

-- CreateIndex
CREATE INDEX "measured_wait_rollup_ride_id_idx" ON "public"."measured_wait_rollup"("ride_id");

-- CreateIndex
CREATE INDEX "ride_prediction_ride_id_idx" ON "public"."ride_prediction"("ride_id");
