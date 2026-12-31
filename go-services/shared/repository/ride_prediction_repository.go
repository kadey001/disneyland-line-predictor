package repository

import (
	"context"
	"fmt"
	"go-services/shared/models"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// RidePredictionRepository is read access to the ride_prediction table for the
// wait-times-api. The predictions themselves are written by the offline batch
// job (ml/predict.py) via pg8000, not here — the API only serves them, so this
// repository is read-only by design.
type RidePredictionRepository struct {
	pool     *pgxpool.Pool
	ownsPool bool
}

// PredictionMaxAge bounds how old a served prediction row may be. The batch job
// runs every ~15 min and each target time is re-predicted by every run until it
// is under 30 min away, so in healthy operation every live point is <~30 min
// old. Anything older means the job has stopped: those rows are anchored on a
// posted wait from hours ago and must not be shown as a forecast.
const PredictionMaxAge = 60 * time.Minute

// NewRidePredictionRepositoryWithPool reuses an existing pool (shared with the
// wait-times-api's history repository) rather than opening a second one against
// the shared-core Cloud SQL instance. Close is a no-op for a borrowed pool.
func NewRidePredictionRepositoryWithPool(pool *pgxpool.Pool) *RidePredictionRepository {
	return &RidePredictionRepository{pool: pool, ownsPool: false}
}

// GetUpcomingPredictions returns the current forward forecast for every ride:
// for each (ride_id, target_time) still in the future, the most recently
// computed row (ties broken toward the shortest horizon, which is the most
// accurate). DISTINCT ON collapses the multiple runs/horizons that can target
// the same time into one clean curve point. Rows older than PredictionMaxAge
// are excluded so a stalled job degrades to "no forecast", not a stale one.
// Ordered by ride then time.
func (r *RidePredictionRepository) GetUpcomingPredictions(ctx context.Context, now time.Time) ([]models.RidePredictionRecord, error) {
	const query = `
		SELECT DISTINCT ON (ride_id, target_time)
		       ride_id, target_time, horizon_min, predicted_wait, lower_wait,
		       upper_wait, inflated_flag, drop_soon_score, model_version, computed_at
		FROM ride_prediction
		WHERE target_time > $1 AND computed_at > $2
		ORDER BY ride_id, target_time, computed_at DESC, horizon_min ASC`

	return r.queryPredictions(ctx, query, now.UTC(), now.UTC().Add(-PredictionMaxAge))
}

// GetUpcomingPredictionsForRide is the single-ride variant.
func (r *RidePredictionRepository) GetUpcomingPredictionsForRide(ctx context.Context, now time.Time, rideID string) ([]models.RidePredictionRecord, error) {
	const query = `
		SELECT DISTINCT ON (ride_id, target_time)
		       ride_id, target_time, horizon_min, predicted_wait, lower_wait,
		       upper_wait, inflated_flag, drop_soon_score, model_version, computed_at
		FROM ride_prediction
		WHERE target_time > $1 AND computed_at > $2 AND ride_id = $3
		ORDER BY ride_id, target_time, computed_at DESC, horizon_min ASC`

	return r.queryPredictions(ctx, query, now.UTC(), now.UTC().Add(-PredictionMaxAge), rideID)
}

func (r *RidePredictionRepository) queryPredictions(ctx context.Context, query string, args ...interface{}) ([]models.RidePredictionRecord, error) {
	rows, err := r.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("failed to query predictions: %w", err)
	}
	defer rows.Close()

	var out []models.RidePredictionRecord
	for rows.Next() {
		var rec models.RidePredictionRecord
		if err := rows.Scan(
			&rec.RideID, &rec.TargetTime, &rec.HorizonMin, &rec.PredictedWait, &rec.LowerWait,
			&rec.UpperWait, &rec.InflatedFlag, &rec.DropSoonScore, &rec.ModelVersion, &rec.ComputedAt,
		); err != nil {
			return nil, fmt.Errorf("failed to scan prediction: %w", err)
		}
		out = append(out, rec)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("error iterating rows: %w", err)
	}
	return out, nil
}

// Close releases the pool if this repository owns it. A borrowed pool is left
// for its owner to close.
func (r *RidePredictionRepository) Close() error {
	if r.pool != nil && r.ownsPool {
		r.pool.Close()
	}
	return nil
}
