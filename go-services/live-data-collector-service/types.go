package main

// Default park IDs for Disney parks (you can customize these)
var defaultParkIDs = []string{
	"7340550b-c14d-4def-80bb-acdb51d49a66", // Disneyland
	"832fcd51-ea19-4e77-85c7-75d5843b127c", // Disney California Adventure
}

// LiveDataCollectorRequest represents the request payload for the function
type LiveDataCollectorRequest struct {
	ParkIDs []string `json:"parkIds"`
}

// LiveDataCollectorResponse represents the response from the function
type LiveDataCollectorResponse struct {
	Success      bool     `json:"success"`
	Message      string   `json:"message"`
	ProcessedIDs []string `json:"processedIds,omitempty"`
	ErrorCount   int      `json:"errorCount,omitempty"`
}

// HealthResponse represents the health check response
type HealthResponse struct {
	Status  string `json:"status"`
	Service string `json:"service"`
	Time    string `json:"time"`
}

// RollupRequest lets the scheduler (or an operator) override the rollup defaults.
// All fields are optional; zero/omitted values fall back to the design defaults.
type RollupRequest struct {
	BucketMinutes int     `json:"bucketMinutes"`
	LookbackHours float64 `json:"lookbackHours"`
	MinSamples    int     `json:"minSamples"`
	MinConfidence float64 `json:"minConfidence"`
	MADThreshold  float64 `json:"madThreshold"`
}

// RollupResponse is returned by POST /rollup.
type RollupResponse struct {
	Success             bool   `json:"success"`
	Message             string `json:"message"`
	ObservationsScanned int    `json:"observationsScanned"`
	BucketsPublished    int    `json:"bucketsPublished"`
	WindowStart         string `json:"windowStart"`
	WindowEnd           string `json:"windowEnd"`
}
