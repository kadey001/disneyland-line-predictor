package repository

import (
	"context"
	"fmt"
	"go-services/shared/db"
	"go-services/shared/models"

	"github.com/jackc/pgx/v5/pgxpool"
)

// QueueObservationRepository handles writes to the queue_observation table.
type QueueObservationRepository struct {
	pool     *pgxpool.Pool
	ownsPool bool
}

// NewQueueObservationRepository creates a repository backed by a Cloud SQL pool.
func NewQueueObservationRepository() (*QueueObservationRepository, error) {
	pool, err := db.NewCloudSQLConnection(context.Background())
	if err != nil {
		return nil, fmt.Errorf("failed to create database connection: %w", err)
	}
	return &QueueObservationRepository{pool: pool, ownsPool: true}, nil
}

// NewQueueObservationRepositoryWithPool reuses an existing pool rather than
// opening one per request. Close is a no-op for a borrowed pool.
func NewQueueObservationRepositoryWithPool(pool *pgxpool.Pool) *QueueObservationRepository {
	return &QueueObservationRepository{pool: pool, ownsPool: false}
}

// InsertObservation persists a validated journey and returns its new id. The
// measured wait is always recomputed server-side from the timestamps.
func (r *QueueObservationRepository) InsertObservation(ctx context.Context, p *models.QueueObservationPayload) (int64, error) {
	var appVersion *string
	if p.AppVersion != "" {
		appVersion = &p.AppVersion
	}

	const query = `
		INSERT INTO queue_observation (
			ride_id, park_id, queue_entered_at, boarded_at, measured_seconds,
			confidence, entry_method, device_hash, app_version
		) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
		RETURNING id`

	var id int64
	err := r.pool.QueryRow(ctx, query,
		p.RideID, p.ParkID, p.QueueEnteredAt.UTC(), p.BoardedAt.UTC(), p.MeasuredSeconds(),
		p.Confidence, string(p.EntryMethod), p.DeviceHash, appVersion,
	).Scan(&id)
	if err != nil {
		return 0, fmt.Errorf("failed to insert queue observation: %w", err)
	}
	return id, nil
}

// CountRecentByDevice returns how many observations a device has submitted in
// the trailing hour and trailing 24 hours (one indexed query — see the
// (device_hash, created_at) index). Used for the per-device rate caps
// (design doc §7.3).
func (r *QueueObservationRepository) CountRecentByDevice(ctx context.Context, deviceHash string) (hourCount, dayCount int, err error) {
	const query = `
		SELECT
			COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '1 hour'),
			COUNT(*)
		FROM queue_observation
		WHERE device_hash = $1 AND created_at > NOW() - INTERVAL '24 hours'`

	if err := r.pool.QueryRow(ctx, query, deviceHash).Scan(&hourCount, &dayCount); err != nil {
		return 0, 0, fmt.Errorf("failed to count recent observations for device: %w", err)
	}
	return hourCount, dayCount, nil
}

// Close releases the connection pool if this repository owns it.
func (r *QueueObservationRepository) Close() error {
	if r.pool != nil && r.ownsPool {
		r.pool.Close()
	}
	return nil
}

// HealthCheck verifies the database connection.
func (r *QueueObservationRepository) HealthCheck(ctx context.Context) error {
	return db.HealthCheck(ctx, r.pool)
}
