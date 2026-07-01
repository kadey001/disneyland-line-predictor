package repository

import (
	"context"
	"fmt"
	"go-services/shared/db"
	"go-services/shared/models"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// MeasuredWaitRollupRepository is all access to the measured_wait_rollup table:
// the /rollup job reads raw journeys and writes aggregates, while the
// wait-times-api reads aggregates to serve the actual-vs-posted view.
type MeasuredWaitRollupRepository struct {
	pool     *pgxpool.Pool
	ownsPool bool
}

// NewMeasuredWaitRollupRepository creates a repository backed by its own Cloud
// SQL pool (used by the rollup job, which runs standalone).
func NewMeasuredWaitRollupRepository() (*MeasuredWaitRollupRepository, error) {
	pool, err := db.NewCloudSQLConnection(context.Background())
	if err != nil {
		return nil, fmt.Errorf("failed to create database connection: %w", err)
	}
	return &MeasuredWaitRollupRepository{pool: pool, ownsPool: true}, nil
}

// NewMeasuredWaitRollupRepositoryWithPool reuses an existing pool (e.g. shared
// with the wait-times-api's history repository) rather than opening a second
// one. Close is a no-op for a borrowed pool — the owner closes it.
func NewMeasuredWaitRollupRepositoryWithPool(pool *pgxpool.Pool) *MeasuredWaitRollupRepository {
	return &MeasuredWaitRollupRepository{pool: pool, ownsPool: false}
}

// GetStandbyObservationsSince returns STANDBY journeys that completed (boarded)
// at or after since — exactly the rows whose buckets the rollup job will
// (re)compute. Only STANDBY is aggregated: Lightning Lane and single-rider
// queues have a different wait distribution and are not what the posted standby
// sign reports. Uses the (ride_id, boarded_at) index.
func (r *MeasuredWaitRollupRepository) GetStandbyObservationsSince(ctx context.Context, since time.Time) ([]models.ObservationForRollup, error) {
	const query = `
		SELECT ride_id, boarded_at, measured_seconds, confidence
		FROM queue_observation
		WHERE entry_method = $1 AND boarded_at >= $2
		ORDER BY ride_id, boarded_at`

	rows, err := r.pool.Query(ctx, query, string(models.EntryStandby), since.UTC())
	if err != nil {
		return nil, fmt.Errorf("failed to query standby observations: %w", err)
	}
	defer rows.Close()

	var out []models.ObservationForRollup
	for rows.Next() {
		var o models.ObservationForRollup
		if err := rows.Scan(&o.RideID, &o.BoardedAt, &o.MeasuredSeconds, &o.Confidence); err != nil {
			return nil, fmt.Errorf("failed to scan observation: %w", err)
		}
		out = append(out, o)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("error iterating rows: %w", err)
	}
	return out, nil
}

// UpsertRollups writes rollup rows, replacing any existing row for the same
// (ride_id, bucket_start). Idempotent: rerunning the job over the same window
// recomputes buckets in place. Returns the number of rows written.
func (r *MeasuredWaitRollupRepository) UpsertRollups(ctx context.Context, records []models.MeasuredWaitRollupRecord) (int, error) {
	if len(records) == 0 {
		return 0, nil
	}

	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return 0, fmt.Errorf("failed to begin transaction: %w", err)
	}
	defer tx.Rollback(ctx)

	const query = `
		INSERT INTO measured_wait_rollup (
			ride_id, bucket_start, sample_count, wait_p50, wait_p25, wait_p75,
			mean_confidence, computed_at
		) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
		ON CONFLICT (ride_id, bucket_start) DO UPDATE SET
			sample_count    = EXCLUDED.sample_count,
			wait_p50        = EXCLUDED.wait_p50,
			wait_p25        = EXCLUDED.wait_p25,
			wait_p75        = EXCLUDED.wait_p75,
			mean_confidence = EXCLUDED.mean_confidence,
			computed_at     = EXCLUDED.computed_at`

	written := 0
	for _, rec := range records {
		if _, err := tx.Exec(ctx, query,
			rec.RideID, rec.BucketStart.UTC(), rec.SampleCount, rec.WaitP50, rec.WaitP25, rec.WaitP75,
			rec.MeanConfidence, rec.ComputedAt.UTC(),
		); err != nil {
			return 0, fmt.Errorf("failed to upsert rollup for ride %s bucket %s: %w", rec.RideID, rec.BucketStart, err)
		}
		written++
	}

	if err := tx.Commit(ctx); err != nil {
		return 0, fmt.Errorf("failed to commit transaction: %w", err)
	}
	return written, nil
}

// GetRollupsSince returns all measured-wait rollups with bucket_start at or
// after since, newest bucket first per ride. Used to serve the actual-vs-posted
// view alongside the posted history.
func (r *MeasuredWaitRollupRepository) GetRollupsSince(ctx context.Context, since time.Time) ([]models.MeasuredWaitRollupRecord, error) {
	const query = `
		SELECT ride_id, bucket_start, sample_count, wait_p50, wait_p25, wait_p75,
		       mean_confidence, computed_at
		FROM measured_wait_rollup
		WHERE bucket_start >= $1
		ORDER BY ride_id, bucket_start DESC`

	return r.queryRollups(ctx, query, since.UTC())
}

// GetRollupsSinceForRide is the single-ride variant of GetRollupsSince.
func (r *MeasuredWaitRollupRepository) GetRollupsSinceForRide(ctx context.Context, since time.Time, rideID string) ([]models.MeasuredWaitRollupRecord, error) {
	const query = `
		SELECT ride_id, bucket_start, sample_count, wait_p50, wait_p25, wait_p75,
		       mean_confidence, computed_at
		FROM measured_wait_rollup
		WHERE bucket_start >= $1 AND ride_id = $2
		ORDER BY bucket_start DESC`

	return r.queryRollups(ctx, query, since.UTC(), rideID)
}

func (r *MeasuredWaitRollupRepository) queryRollups(ctx context.Context, query string, args ...interface{}) ([]models.MeasuredWaitRollupRecord, error) {
	rows, err := r.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("failed to query rollups: %w", err)
	}
	defer rows.Close()

	var out []models.MeasuredWaitRollupRecord
	for rows.Next() {
		var rec models.MeasuredWaitRollupRecord
		if err := rows.Scan(
			&rec.RideID, &rec.BucketStart, &rec.SampleCount, &rec.WaitP50, &rec.WaitP25, &rec.WaitP75,
			&rec.MeanConfidence, &rec.ComputedAt,
		); err != nil {
			return nil, fmt.Errorf("failed to scan rollup: %w", err)
		}
		out = append(out, rec)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("error iterating rows: %w", err)
	}
	return out, nil
}

// Close releases the connection pool if this repository owns it. A borrowed pool
// (see NewMeasuredWaitRollupRepositoryWithPool) is left for its owner to close.
func (r *MeasuredWaitRollupRepository) Close() error {
	if r.pool != nil && r.ownsPool {
		r.pool.Close()
	}
	return nil
}

// HealthCheck verifies the database connection.
func (r *MeasuredWaitRollupRepository) HealthCheck(ctx context.Context) error {
	return db.HealthCheck(ctx, r.pool)
}
