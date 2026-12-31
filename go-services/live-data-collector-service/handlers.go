package main

import (
	"encoding/json"
	"fmt"
	"go-services/shared"
	"go-services/shared/models"
	"go-services/shared/repository"
	"go-services/shared/service"
	"net/http"
	"time"
)

// healthHandler handles the /health endpoint
func healthHandler(w http.ResponseWriter, r *http.Request) {
	// Set CORS headers
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Methods", "GET, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type")

	if r.Method == "OPTIONS" {
		w.WriteHeader(http.StatusOK)
		return
	}

	if r.Method != http.MethodGet {
		writeErrorResponse(w, http.StatusMethodNotAllowed, "Only GET method is allowed")
		return
	}

	response := HealthResponse{
		Status:  "healthy",
		Service: "live-data-collector",
		Time:    time.Now().UTC().Format(time.RFC3339),
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	json.NewEncoder(w).Encode(response)
}

// collectHandler handles the /collect endpoint for data collection
func collectHandler(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	// Set CORS headers for browser requests
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Methods", "POST, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type")

	if r.Method == "OPTIONS" {
		w.WriteHeader(http.StatusOK)
		return
	}

	// Only allow POST requests
	if r.Method != http.MethodPost {
		writeErrorResponse(w, http.StatusMethodNotAllowed, "Only POST method is allowed")
		return
	}

	// Parse request body
	var req LiveDataCollectorRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		// Check if body is empty (EOF) vs malformed JSON
		if err.Error() == "EOF" {
			logger.Debugf("Empty request body received, using default park configuration")
		} else {
			logger.Infof("Failed to parse request body, using defaults: %v", err)
		}
		req.ParkIDs = defaultParkIDs
	}

	// Use defaults if no park IDs provided
	if len(req.ParkIDs) == 0 {
		req.ParkIDs = defaultParkIDs
	}

	// Initialize repository and service
	pool, err := getPool()
	if err != nil {
		logger.Errorf("Failed to initialize repository: %v", err)
		writeErrorResponse(w, http.StatusInternalServerError, "Failed to initialize database connection")
		return
	}
	repo := repository.NewRideDataHistoryRepositoryWithPool(pool)

	rideDataService := service.NewRideDataHistoryService(repo, logger)

	// Perform health check
	if err := rideDataService.HealthCheck(ctx); err != nil {
		logger.Errorf("Health check failed: %v", err)
		writeErrorResponse(w, http.StatusInternalServerError, "Database health check failed")
		return
	}

	// Process each park
	successCount := 0
	var processedIDs []string
	var lastError error
	totalInserted := 0
	totalSkipped := 0

	for _, parkID := range req.ParkIDs {
		select {
		case <-ctx.Done():
			logger.Infof("Context cancelled, stopping processing")
			goto finish
		default:
			if inserted, skipped, err := rideDataService.FetchAndStoreParkData(ctx, parkID); err != nil {
				logger.Errorf("Failed to process park %s: %v", parkID, err)
				lastError = err
			} else {
				successCount++
				processedIDs = append(processedIDs, parkID)
				totalInserted += inserted
				totalSkipped += skipped
			}
		}
	}

finish:
	// Prepare response
	errorCount := len(req.ParkIDs) - successCount
	response := LiveDataCollectorResponse{
		Success:      errorCount == 0,
		ProcessedIDs: processedIDs,
		ErrorCount:   errorCount,
	}

	if response.Success {
		response.Message = fmt.Sprintf("Successfully processed %d parks (%d records inserted, %d skipped)",
			successCount, totalInserted, totalSkipped)
	} else {
		response.Message = fmt.Sprintf("Processed %d/%d parks with %d errors", successCount, len(req.ParkIDs), errorCount)
		if lastError != nil {
			response.Message += fmt.Sprintf(". Last error: %v", lastError)
		}
	}

	// Write response
	w.Header().Set("Content-Type", "application/json")
	if response.Success {
		w.WriteHeader(http.StatusOK)
	} else {
		w.WriteHeader(http.StatusPartialContent)
	}

	if err := json.NewEncoder(w).Encode(response); err != nil {
		logger.Errorf("Failed to encode response: %v", err)
	}

	logger.Infof("Collection completed: %s", response.Message)
}

// observationsHandler handles POST /observations — ingest one finished queue
// journey from the mobile app (design doc §7.2). It validates plausibility,
// confirms the ride is one we track, then stores the journey. The measured wait
// is recomputed server-side; no coordinates are ever accepted or stored.
func observationsHandler(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Methods", "POST, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type")

	if r.Method == "OPTIONS" {
		w.WriteHeader(http.StatusOK)
		return
	}
	if r.Method != http.MethodPost {
		writeErrorResponse(w, http.StatusMethodNotAllowed, "Only POST method is allowed")
		return
	}

	var payload models.QueueObservationPayload
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		writeErrorResponse(w, http.StatusBadRequest, "Invalid JSON body")
		return
	}

	// Basic plausibility validation (does not confidence-gate; that is done at rollup).
	if err := payload.Validate(); err != nil {
		logger.Infof("Rejected observation: %v", err)
		writeErrorResponse(w, http.StatusBadRequest, fmt.Sprintf("Invalid observation: %v", err))
		return
	}

	// Only accept journeys for rides we actually track.
	if !shared.IsRideFiltered(payload.ParkID, payload.RideID) {
		writeErrorResponse(w, http.StatusBadRequest, "Unknown ride or park")
		return
	}

	// TODO(M2): verify payload.Attestation (Play Integrity / App Attest) before
	// insert (design doc §7.3). Needs the store accounts; not yet implemented.

	pool, err := getPool()
	if err != nil {
		logger.Errorf("Failed to initialize observation repository: %v", err)
		writeErrorResponse(w, http.StatusInternalServerError, "Failed to initialize database connection")
		return
	}
	repo := repository.NewQueueObservationRepositoryWithPool(pool)

	// Per-device rate caps (design doc §7.3). 429 is deliberate: the app's
	// upload queue treats it as transient and retries with backoff, so a
	// legitimate burst (a day of queued journeys flushed on reconnect) lands
	// across a couple of windows while floods are rejected.
	hourCount, dayCount, err := repo.CountRecentByDevice(ctx, payload.DeviceHash)
	if err != nil {
		logger.Errorf("Failed to check device rate: %v", err)
		writeErrorResponse(w, http.StatusInternalServerError, "Failed to check submission rate")
		return
	}
	if limit := models.CheckObservationRate(hourCount, dayCount); !limit.Allowed {
		logger.Infof("Rate-limited observation for ride %s (device %d/hr, %d/day)",
			payload.RideID, hourCount, dayCount)
		w.Header().Set("Retry-After", fmt.Sprintf("%d", int(limit.RetryAfter.Seconds())))
		writeErrorResponse(w, http.StatusTooManyRequests, "Submission rate limit exceeded")
		return
	}

	id, err := repo.InsertObservation(ctx, &payload)
	if err != nil {
		logger.Errorf("Failed to insert observation: %v", err)
		writeErrorResponse(w, http.StatusInternalServerError, "Failed to store observation")
		return
	}

	logger.Infof("Stored observation %d for ride %s (%ds, confidence %.2f)",
		id, payload.RideID, payload.MeasuredSeconds(), payload.Confidence)

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	if err := json.NewEncoder(w).Encode(map[string]interface{}{
		"success":         true,
		"id":              id,
		"measuredSeconds": payload.MeasuredSeconds(),
	}); err != nil {
		logger.Errorf("Failed to encode response: %v", err)
	}
}

// rollupHandler handles POST /rollup — aggregate recent standby journeys into
// measured_wait_rollup buckets (design doc §8). Intended to be invoked on a
// schedule (Cloud Scheduler), like /collect. It is idempotent: re-running over
// an overlapping window recomputes buckets in place. An empty body uses the
// defaults; a JSON body may override bucket size, lookback, and the gates.
func rollupHandler(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Methods", "POST, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type")

	if r.Method == "OPTIONS" {
		w.WriteHeader(http.StatusOK)
		return
	}
	if r.Method != http.MethodPost {
		writeErrorResponse(w, http.StatusMethodNotAllowed, "Only POST method is allowed")
		return
	}

	// Optional overrides; an empty body (EOF) just uses the defaults.
	var req RollupRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil && err.Error() != "EOF" {
		writeErrorResponse(w, http.StatusBadRequest, "Invalid JSON body")
		return
	}

	params := models.RollupParams{
		Bucket:        time.Duration(req.BucketMinutes) * time.Minute,
		Lookback:      time.Duration(req.LookbackHours * float64(time.Hour)),
		MinSamples:    req.MinSamples,
		MinConfidence: req.MinConfidence,
		MADThreshold:  req.MADThreshold,
	}

	// TODO(M2): like /collect, /rollup should only be reachable by the scheduler
	// (Cloud Run IAM / OIDC), not the public internet.

	pool, err := getPool()
	if err != nil {
		logger.Errorf("Failed to initialize rollup repository: %v", err)
		writeErrorResponse(w, http.StatusInternalServerError, "Failed to initialize database connection")
		return
	}
	repo := repository.NewMeasuredWaitRollupRepositoryWithPool(pool)

	if err := repo.HealthCheck(ctx); err != nil {
		logger.Errorf("Rollup health check failed: %v", err)
		writeErrorResponse(w, http.StatusInternalServerError, "Database health check failed")
		return
	}

	rollupService := service.NewRollupService(repo, logger)
	result, err := rollupService.Run(ctx, params, time.Now())
	if err != nil {
		logger.Errorf("Rollup run failed: %v", err)
		writeErrorResponse(w, http.StatusInternalServerError, "Failed to compute rollups")
		return
	}

	resp := RollupResponse{
		Success:             true,
		Message:             fmt.Sprintf("Published %d rollup buckets from %d standby journeys", result.BucketsPublished, result.ObservationsScanned),
		ObservationsScanned: result.ObservationsScanned,
		BucketsPublished:    result.BucketsPublished,
		WindowStart:         result.WindowStart.Format(time.RFC3339),
		WindowEnd:           result.WindowEnd.Format(time.RFC3339),
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	if err := json.NewEncoder(w).Encode(resp); err != nil {
		logger.Errorf("Failed to encode response: %v", err)
	}
	logger.Infof("Rollup completed: %s", resp.Message)
}

// rootHandler handles the root endpoint for basic service info
func rootHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	response := map[string]interface{}{
		"service":   "live-data-collector",
		"version":   "1.0.0",
		"endpoints": []string{"/health", "/collect", "/observations", "/rollup"},
		"status":    "running",
	}
	json.NewEncoder(w).Encode(response)
}

// writeErrorResponse writes an error response to the client
func writeErrorResponse(w http.ResponseWriter, statusCode int, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(statusCode)

	response := LiveDataCollectorResponse{
		Success: false,
		Message: message,
	}

	if err := json.NewEncoder(w).Encode(response); err != nil {
		logger.Errorf("Failed to encode error response: %v", err)
	}
}
