package main

import (
	"context"
	"encoding/json"
	"fmt"
	"go-services/shared"
	"go-services/shared/models"
	"go-services/shared/repository"
	"go-services/shared/response"
	"log"
	"net/http"
	"sort"
	"time"
)

// buildMeasuredWaits groups measured-wait rollups by ride (newest bucket first)
// and returns both the per-ride series and each ride's most recent P50 (the
// "actual" number for the live view). Rollups for untracked rides are dropped.
// Pure so it can be unit-tested without a database.
func buildMeasuredWaits(rollups []models.MeasuredWaitRollupRecord, tracked map[string]bool) (map[string][]MeasuredWaitEntry, map[string]int) {
	grouped := make(map[string][]MeasuredWaitEntry)
	for _, roll := range rollups {
		if !tracked[roll.RideID] {
			continue
		}
		grouped[roll.RideID] = append(grouped[roll.RideID], MeasuredWaitEntry{
			BucketStart:    roll.BucketStart,
			WaitP50:        roll.WaitP50,
			WaitP25:        roll.WaitP25,
			WaitP75:        roll.WaitP75,
			SampleCount:    roll.SampleCount,
			MeanConfidence: roll.MeanConfidence,
		})
	}

	latestP50 := make(map[string]int)
	for rideID, series := range grouped {
		sort.Slice(series, func(i, j int) bool {
			return series[i].BucketStart.After(series[j].BucketStart)
		})
		latestP50[rideID] = series[0].WaitP50
	}
	return grouped, latestP50
}

// buildPredictions groups upcoming model predictions by ride, ordered by
// targetTime ascending (a forward curve). Predictions for untracked rides are
// dropped. Pure so it can be unit-tested without a database.
func buildPredictions(preds []models.RidePredictionRecord, tracked map[string]bool) map[string][]PredictionEntry {
	grouped := make(map[string][]PredictionEntry)
	for _, p := range preds {
		if !tracked[p.RideID] {
			continue
		}
		grouped[p.RideID] = append(grouped[p.RideID], PredictionEntry{
			TargetTime:    p.TargetTime,
			HorizonMin:    p.HorizonMin,
			PredictedWait: p.PredictedWait,
			LowerWait:     p.LowerWait,
			UpperWait:     p.UpperWait,
			ModelVersion:  p.ModelVersion,
		})
	}
	for _, series := range grouped {
		sort.Slice(series, func(i, j int) bool {
			return series[i].TargetTime.Before(series[j].TargetTime)
		})
	}
	return grouped
}

// clampWindowHours bounds the caller-supplied window_hours (see the Max*
// constants). Non-positive values pass through: they mean "use the default".
func clampWindowHours(rideID string, windowHours int) int {
	if rideID == "" && windowHours > MaxWindowHoursAllRides {
		return MaxWindowHoursAllRides
	}
	if windowHours > MaxWindowHoursOneRide {
		return MaxWindowHoursOneRide
	}
	return windowHours
}

// waitTimesHandler handles the /wait-times endpoint
func waitTimesHandler(repo *repository.RideDataHistoryRepository, rollupRepo *repository.MeasuredWaitRollupRepository, predictionRepo *repository.RidePredictionRepository) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		// Always set CORS headers so preflight works from browsers
		origin := r.Header.Get("Origin")
		if AllowedOrigins[origin] {
			w.Header().Set("Access-Control-Allow-Origin", origin)
		}
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")

		// Handle preflight
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusOK)
			return
		}

		// Allow both GET and POST
		if r.Method != http.MethodGet && r.Method != http.MethodPost {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}

		// Determine optional ride_id — prefer query param, fallback to JSON body (only for POST)
		rideID := r.URL.Query().Get("ride_id")
		if rideID == "" && r.Method == http.MethodPost {
			// try JSON body (it's optional; ignore EOF / empty body)
			var body struct {
				RideID string `json:"ride_id"`
			}
			if err := json.NewDecoder(r.Body).Decode(&body); err == nil {
				rideID = body.RideID
			}
		}

		// Support window_hours query parameter to limit history data size
		windowHoursStr := r.URL.Query().Get("window_hours")
		windowHours := 0
		if windowHoursStr != "" {
			fmt.Sscanf(windowHoursStr, "%d", &windowHours)
		}

		// Default history window logic:
		// 1. If window_hours is provided, use it.
		// 2. If ride_id is provided, default to 24 hours (full detail for one ride).
		// 3. If no ride_id and no window_hours, default to 4 hours (small payload for overview).
		windowHours = clampWindowHours(rideID, windowHours)

		var historyWindow time.Duration
		if windowHours > 0 {
			historyWindow = time.Duration(windowHours) * time.Hour
		} else if rideID != "" {
			historyWindow = DataHours // 24 hours
		} else {
			historyWindow = 4 * time.Hour // Reduced default for overview
		}

		log.Printf("Processing wait times request (ride_id=%s, window=%v)", rideID, historyWindow)

		// Query for latest entries for all rides (always unfiltered)
		ctx, cancel := context.WithTimeout(context.Background(), RequestTimeout)
		defer cancel()

		latestRideData, err := repo.GetLatestRideDataForAllRides(ctx)
		if err != nil {
			log.Printf("Failed to get latest ride data: %v", err)
			http.Error(w, "Failed to retrieve ride data", http.StatusInternalServerError)
			return
		}

		log.Printf("Retrieved %d latest ride data records for all rides", len(latestRideData))

		// Query the ride_data_history table for data within the determined window
		since := time.Now().Add(-historyWindow)
		ctx2, cancel2 := context.WithTimeout(context.Background(), RequestTimeout)
		defer cancel2()

		var rideDataHistory []*models.RideDataHistoryRecord
		if rideID != "" {
			rideDataHistory, err = repo.GetRideDataHistorySinceForRide(ctx2, since, rideID)
		} else {
			rideDataHistory, err = repo.GetRideDataHistorySince(ctx2, since)
		}
		
		if err != nil {
			log.Printf("Failed to get ride data history: %v", err)
			http.Error(w, "Failed to retrieve ride data", http.StatusInternalServerError)
			return
		}

		log.Printf("Retrieved %d ride data history records from the past window", len(rideDataHistory))

		// Process filtered records to build history
		groupedRidesHistory := make(map[string][]RideHistoryEntry)

		for _, record := range rideDataHistory {
			// Only process records for rides that are in our filtered list
			if shared.IsRideFiltered(record.ParkID, record.RideID) {
				// Pass the standby wait time through as-is. A nil value (closed /
				// no standby) marshals to JSON null so the client can distinguish a
				// closed period from a genuine 0-minute walk-on.
				historyEntry := RideHistoryEntry{
					WaitTime:     record.StandbyWaitTime,
					Status:       record.Status,
					SnapshotTime: record.LastUpdated,
				}
				groupedRidesHistory[record.RideID] = append(groupedRidesHistory[record.RideID], historyEntry)
			}
		}

		// Sort each ride's history by SnapshotTime descending (latest first)
		for _, history := range groupedRidesHistory {
			sort.Slice(history, func(i, j int) bool {
				return history[i].SnapshotTime.After(history[j].SnapshotTime)
			})
		}

		// Set of tracked ride ids (from the always-unfiltered latest data), used
		// to scope the crowdsourced rollups.
		trackedRides := make(map[string]bool)
		for _, record := range latestRideData {
			if shared.IsRideFiltered(record.ParkID, record.RideID) {
				trackedRides[record.RideID] = true
			}
		}

		// Query measured-wait rollups (crowdsourced actuals) for the same window.
		// This is supplementary: if it fails — e.g. the migration isn't applied
		// yet or the table is empty — we log and serve posted data without it.
		ctxR, cancelR := context.WithTimeout(context.Background(), RequestTimeout)
		defer cancelR()

		var rollups []models.MeasuredWaitRollupRecord
		if rideID != "" {
			rollups, err = rollupRepo.GetRollupsSinceForRide(ctxR, since, rideID)
		} else {
			rollups, err = rollupRepo.GetRollupsSince(ctxR, since)
		}
		if err != nil {
			log.Printf("Failed to get measured-wait rollups (serving without them): %v", err)
			rollups = nil
			err = nil
		}
		groupedMeasuredWaits, latestMeasuredP50 := buildMeasuredWaits(rollups, trackedRides)
		log.Printf("Retrieved measured-wait rollups for %d rides", len(groupedMeasuredWaits))

		// Query upcoming model predictions (ride_prediction) — same supplementary
		// contract as the rollups: if the table is missing/empty or the query
		// fails, log and serve posted data without them.
		ctxP, cancelP := context.WithTimeout(context.Background(), RequestTimeout)
		defer cancelP()

		now := time.Now()
		var predictions []models.RidePredictionRecord
		if rideID != "" {
			predictions, err = predictionRepo.GetUpcomingPredictionsForRide(ctxP, now, rideID)
		} else {
			predictions, err = predictionRepo.GetUpcomingPredictions(ctxP, now)
		}
		if err != nil {
			log.Printf("Failed to get ride predictions (serving without them): %v", err)
			predictions = nil
			err = nil
		}
		groupedPredictions := buildPredictions(predictions, trackedRides)
		log.Printf("Retrieved predictions for %d rides", len(groupedPredictions))

		// Build liveWaitTime list from the latest entries for filtered rides only
		var liveWaitTime []LiveWaitTimeEntry
		for _, record := range latestRideData {
			// Only include rides that are in our filtered list
			if shared.IsRideFiltered(record.ParkID, record.RideID) {
				liveEntry := LiveWaitTimeEntry{
					RideID:      record.RideID,
					RideName:    record.Name,
					WaitTime:    record.StandbyWaitTime,
					Status:      record.Status,
					LastUpdated: record.LastUpdated,
				}
				if p50, ok := latestMeasuredP50[record.RideID]; ok {
					measured := p50
					liveEntry.MeasuredWait = &measured
				}
				liveWaitTime = append(liveWaitTime, liveEntry)
			}
		}

		// Build attraction atlas from latest ride data (filtered rides only, grouped by park)
		attractionAtlas := make([]ParkAtlasEntry, 0)
		parkRidesMap := make(map[string][]AttractionAtlasEntry)

		// Group rides by park
		for _, record := range latestRideData {
			// Only include rides that are in our filtered list
			if shared.IsRideFiltered(record.ParkID, record.RideID) {
				entry := AttractionAtlasEntry{
					RideID:   record.RideID,
					RideName: record.Name,
				}
				parkRidesMap[record.ParkID] = append(parkRidesMap[record.ParkID], entry)
			}
		}

		// Build park entries with park names
		for parkID, rides := range parkRidesMap {
			if parkInfo, exists := shared.ParkNames[parkID]; exists {
				parkEntry := ParkAtlasEntry{
					ParkID:   parkInfo.ID,
					ParkName: parkInfo.Name,
					Rides:    rides,
				}
				attractionAtlas = append(attractionAtlas, parkEntry)
			}
		}

		// If ride_id provided, filter the history data only
		if rideID != "" {
			if history, exists := groupedRidesHistory[rideID]; exists {
				groupedRidesHistory = map[string][]RideHistoryEntry{rideID: history}
			} else {
				groupedRidesHistory = make(map[string][]RideHistoryEntry)
			}
		}

		// Create the response structure. GroupedMeasuredWaits is already scoped to
		// the requested ride when ride_id is set (see the query above), mirroring
		// GroupedRidesHistory.
		// GroupedPredictions is already scoped to the requested ride when ride_id
		// is set (see the query above), mirroring GroupedRidesHistory.
		waitTimesResponse := WaitTimesResponse{
			LiveWaitTime:         liveWaitTime,
			AttractionAtlas:      attractionAtlas,
			GroupedRidesHistory:  groupedRidesHistory,
			GroupedMeasuredWaits: groupedMeasuredWaits,
			GroupedPredictions:   groupedPredictions,
		}

		// Use shared response utility to handle JSON encoding, caching, and compression
		if err := response.WriteJSONWithDefaults(w, r, waitTimesResponse); err != nil {
			log.Printf("Failed to write response: %v", err)
			response.WriteError(w, http.StatusInternalServerError, "Failed to encode response")
			return
		}

		// Calculate total history entries for logging
		totalHistory := 0
		for _, history := range groupedRidesHistory {
			totalHistory += len(history)
		}
		log.Printf("Successfully processed wait times request (live=%d, history=%d)", len(liveWaitTime), totalHistory)
	}
}

// healthHandler handles the /health endpoint
func healthHandler(w http.ResponseWriter, r *http.Request) {
	healthResponse := HealthResponse{
		Status:  "healthy",
		Service: ServiceName,
	}

	if err := response.WriteJSONWithDefaults(w, r, healthResponse); err != nil {
		log.Printf("Failed to write health response: %v", err)
		response.WriteError(w, http.StatusInternalServerError, "Failed to encode health response")
	}
}

// rootHandler handles the root endpoint for basic service info
func rootHandler(w http.ResponseWriter, r *http.Request) {
	serviceInfo := ServiceInfo{
		Service:   ServiceName,
		Version:   ServiceVersion,
		Endpoints: []string{"/health", "/wait-times"},
		Status:    "running",
	}

	if err := response.WriteJSONWithDefaults(w, r, serviceInfo); err != nil {
		log.Printf("Failed to write root response: %v", err)
		response.WriteError(w, http.StatusInternalServerError, "Failed to encode service info")
	}
}
