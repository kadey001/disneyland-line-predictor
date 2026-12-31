package service

import (
	"context"
	"fmt"
	"go-services/shared/models"
	"time"
)

// RollupStore is the data access the rollup job needs: read recent standby
// journeys and upsert the aggregated rollups. Defined as an interface so the
// service is unit-testable without a database.
type RollupStore interface {
	GetStandbyObservationsSince(ctx context.Context, since time.Time) ([]models.ObservationForRollup, error)
	UpsertRollups(ctx context.Context, records []models.MeasuredWaitRollupRecord) (int, error)
	HealthCheck(ctx context.Context) error
}

// RollupResult summarizes one rollup run.
type RollupResult struct {
	WindowStart         time.Time
	WindowEnd           time.Time
	ObservationsScanned int
	BucketsPublished    int
}

// RollupService aggregates raw queue_observation journeys into
// measured_wait_rollup buckets (design doc §8).
type RollupService struct {
	store  RollupStore
	logger Logger
}

// NewRollupService creates a rollup service over the given store.
func NewRollupService(store RollupStore, logger Logger) *RollupService {
	return &RollupService{store: store, logger: logger}
}

// Run aggregates all standby journeys that completed within the trailing
// lookback window into robust per-bucket rollups and upserts them. now is
// injected for testability. The window start is snapped down to a bucket
// boundary so every recomputed bucket is fully represented, and the lookback
// (default 6h > the 4h max plausible wait) ensures late-completing journeys are
// folded into their bucket on a later run. The upsert makes reruns idempotent.
func (s *RollupService) Run(ctx context.Context, p models.RollupParams, now time.Time) (RollupResult, error) {
	p = p.Normalize()
	windowEnd := now.UTC()
	windowStart := models.BucketStart(windowEnd.Add(-p.Lookback), p.Bucket)

	obs, err := s.store.GetStandbyObservationsSince(ctx, windowStart)
	if err != nil {
		return RollupResult{}, fmt.Errorf("failed to load observations: %w", err)
	}

	records := models.BuildRollups(obs, p, windowEnd)

	published, err := s.store.UpsertRollups(ctx, records)
	if err != nil {
		return RollupResult{}, fmt.Errorf("failed to upsert rollups: %w", err)
	}

	s.logger.Infof("Rollup run: scanned %d standby journeys in [%s, %s), published %d buckets",
		len(obs), windowStart.Format(time.RFC3339), windowEnd.Format(time.RFC3339), published)

	return RollupResult{
		WindowStart:         windowStart,
		WindowEnd:           windowEnd,
		ObservationsScanned: len(obs),
		BucketsPublished:    published,
	}, nil
}
