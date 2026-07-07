-- CreateIndex
-- Serves the per-device rate-limit lookups on /observations ingest (design doc §7.3).
CREATE INDEX "queue_observation_device_hash_created_at_idx" ON "public"."queue_observation"("device_hash", "created_at");
