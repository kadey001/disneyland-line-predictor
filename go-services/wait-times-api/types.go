package main

import "time"

// AllowedOrigins contains the list of allowed origins for CORS
var AllowedOrigins = map[string]bool{
	"https://disneyland-line-predictor.vercel.app": true, // Production Vercel URL
	"http://localhost:3000":                        true, // Local development (Next.js dev + Expo web preview)
}

// HealthResponse represents the health check response
type HealthResponse struct {
	Status  string `json:"status"`
	Service string `json:"service"`
}

// ServiceInfo represents the service information response
type ServiceInfo struct {
	Service   string   `json:"service"`
	Version   string   `json:"version"`
	Endpoints []string `json:"endpoints"`
	Status    string   `json:"status"`
}

// Constants for the service
const (
	ServiceName    = "wait-times-api"
	ServiceVersion = "1.0.0"
	DataHours      = 24 * time.Hour
	// Caps on the caller-supplied window_hours. The endpoint is public and
	// db-f1-micro is small: an all-rides request is capped at a week, while a
	// single ride may pull up to a year (ml/live_data.py trains on that).
	MaxWindowHoursAllRides = 24 * 7
	MaxWindowHoursOneRide  = 24 * 365
	RequestTimeout = 30 * time.Second
)

// LiveWaitTimeEntry represents the most recent wait time for a ride.
// MeasuredWait is the latest crowdsourced measured wait (rollup P50, minutes) —
// the "actual" counterpart to the posted WaitTime. It is a pointer so it
// serializes to JSON null when there is no crowd data for the ride yet.
type LiveWaitTimeEntry struct {
	RideID       string    `json:"rideId"`
	RideName     string    `json:"rideName"`
	WaitTime     *int      `json:"waitTime"`
	MeasuredWait *int      `json:"measuredWait"`
	Status       string    `json:"status"`
	LastUpdated  time.Time `json:"lastUpdated"`
}

// MeasuredWaitEntry is one crowdsourced measured-wait bucket for a ride — the
// "actual" time series that parallels the posted RideHistoryEntry series. Waits
// are in minutes (directly comparable to the posted waitTime).
type MeasuredWaitEntry struct {
	BucketStart    time.Time `json:"bucketStart"`
	WaitP50        int       `json:"waitP50"`
	WaitP25        int       `json:"waitP25"`
	WaitP75        int       `json:"waitP75"`
	SampleCount    int       `json:"sampleCount"`
	MeanConfidence float64   `json:"meanConfidence"`
}

// PredictionEntry is one precomputed model forecast point for a ride — the
// predicted posted wait at a future target time, with a P25/P75 band. Sourced
// from ride_prediction and parallel to the measured/history series. Minutes.
type PredictionEntry struct {
	TargetTime    time.Time `json:"targetTime"`
	HorizonMin    int       `json:"horizonMin"`
	PredictedWait int       `json:"predictedWait"`
	LowerWait     int       `json:"lowerWait"`
	UpperWait     int       `json:"upperWait"`
	ModelVersion  string    `json:"modelVersion"`
}

// RideHistoryEntry represents a historical wait time entry for a ride.
// WaitTime is a pointer so a closed/no-standby snapshot serializes to JSON null,
// letting clients distinguish a closure from a genuine 0-minute walk-on.
type RideHistoryEntry struct {
	WaitTime     *int      `json:"waitTime"`
	Status       string    `json:"status"`
	SnapshotTime time.Time `json:"snapshotTime"`
}

// AttractionAtlasEntry represents a ride entry in the attraction atlas
type AttractionAtlasEntry struct {
	RideID   string `json:"rideId"`
	RideName string `json:"rideName"`
}

// ParkAtlasEntry represents a park entry in the attraction atlas
type ParkAtlasEntry struct {
	ParkID   string                 `json:"parkId"`
	ParkName string                 `json:"parkName"`
	Rides    []AttractionAtlasEntry `json:"rides"`
}

// WaitTimesResponse represents the response structure with live and historical
// data. GroupedMeasuredWaits carries the crowdsourced actuals, keyed by rideId
// and parallel to GroupedRidesHistory (empty until rollups exist).
type WaitTimesResponse struct {
	LiveWaitTime         []LiveWaitTimeEntry            `json:"liveWaitTime"`
	AttractionAtlas      []ParkAtlasEntry               `json:"attractionAtlas"`
	GroupedRidesHistory  map[string][]RideHistoryEntry  `json:"groupedRidesHistory"`
	GroupedMeasuredWaits map[string][]MeasuredWaitEntry `json:"groupedMeasuredWaits"`
	// Forward model forecast per ride (ride_prediction), keyed by rideId and
	// ordered by targetTime. Empty until the batch predict job has run for a ride.
	GroupedPredictions map[string][]PredictionEntry `json:"groupedPredictions"`
}
