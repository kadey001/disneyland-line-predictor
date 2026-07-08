package models

import "time"

// RidePredictionRecord is a persisted ride_prediction row (mirrors the Prisma
// model). It is precomputed model output written by the offline batch predict
// job (ml/predict.py) and served read-only by the wait-times-api. Waits are in
// minutes; times are UTC. InflatedFlag and DropSoonScore are Phase 2/3 outputs
// and are currently written as false / 0.
type RidePredictionRecord struct {
	RideID        string
	TargetTime    time.Time
	HorizonMin    int
	PredictedWait int
	LowerWait     int
	UpperWait     int
	InflatedFlag  bool
	DropSoonScore float64
	ModelVersion  string
	ComputedAt    time.Time
}
