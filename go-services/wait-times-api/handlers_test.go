package main

import (
	"encoding/json"
	"go-services/shared/models"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestHealthHandler(t *testing.T) {
	tests := []struct {
		name           string
		method         string
		expectedStatus int
	}{
		{
			name:           "GET request",
			method:         "GET",
			expectedStatus: http.StatusOK,
		},
		{
			name:           "POST request",
			method:         "POST",
			expectedStatus: http.StatusOK,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest(tt.method, "/health", nil)
			w := httptest.NewRecorder()

			healthHandler(w, req)

			if w.Code != tt.expectedStatus {
				t.Errorf("Expected status %d, got %d", tt.expectedStatus, w.Code)
			}

			var response HealthResponse
			if err := json.Unmarshal(w.Body.Bytes(), &response); err != nil {
				t.Errorf("Failed to unmarshal response: %v", err)
			}

			if response.Status != "healthy" {
				t.Errorf("Expected status 'healthy', got '%s'", response.Status)
			}

			if response.Service != ServiceName {
				t.Errorf("Expected service '%s', got '%s'", ServiceName, response.Service)
			}
		})
	}
}

func TestRootHandler(t *testing.T) {
	req := httptest.NewRequest("GET", "/", nil)
	w := httptest.NewRecorder()

	rootHandler(w, req)

	if w.Code != http.StatusOK {
		t.Errorf("Expected status %d, got %d", http.StatusOK, w.Code)
	}

	var response ServiceInfo
	if err := json.Unmarshal(w.Body.Bytes(), &response); err != nil {
		t.Errorf("Failed to unmarshal response: %v", err)
	}

	if response.Service != ServiceName {
		t.Errorf("Expected service '%s', got '%s'", ServiceName, response.Service)
	}

	if response.Version != ServiceVersion {
		t.Errorf("Expected version '%s', got '%s'", ServiceVersion, response.Version)
	}

	if len(response.Endpoints) == 0 {
		t.Error("Expected endpoints to be populated")
	}

	if response.Status != "running" {
		t.Errorf("Expected status 'running', got '%s'", response.Status)
	}
}

func TestCORSHeaders(t *testing.T) {
	// Test allowed origin
	req := httptest.NewRequest("OPTIONS", "/wait-times", nil)
	req.Header.Set("Origin", "http://localhost:3000")
	w := httptest.NewRecorder()

	// We need to create a mock handler that includes CORS logic
	// For now, just test that the handler doesn't panic
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Simulate CORS logic from waitTimesHandler
		origin := r.Header.Get("Origin")
		if AllowedOrigins[origin] {
			w.Header().Set("Access-Control-Allow-Origin", origin)
		}
		w.Header().Set("Access-Control-Allow-Methods", "POST, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")

		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusOK)
			return
		}
	})

	handler.ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Errorf("Expected status %d, got %d", http.StatusOK, w.Code)
	}

	expectedOrigin := "http://localhost:3000"
	actualOrigin := w.Header().Get("Access-Control-Allow-Origin")
	if actualOrigin != expectedOrigin {
		t.Errorf("Expected CORS origin '%s', got '%s'", expectedOrigin, actualOrigin)
	}
}

func TestAllowedOrigins(t *testing.T) {
	tests := []struct {
		origin   string
		expected bool
	}{
		{"https://disneyland-line-predictor.vercel.app", true},
		{"http://localhost:3000", true},
		{"https://malicious-site.com", false},
		{"", false},
	}

	for _, tt := range tests {
		t.Run(tt.origin, func(t *testing.T) {
			result := AllowedOrigins[tt.origin]
			if result != tt.expected {
				t.Errorf("Origin '%s': expected %v, got %v", tt.origin, tt.expected, result)
			}
		})
	}
}

func TestConstants(t *testing.T) {
	if ServiceName != "wait-times-api" {
		t.Errorf("Expected ServiceName 'wait-times-api', got '%s'", ServiceName)
	}

	if ServiceVersion != "1.0.0" {
		t.Errorf("Expected ServiceVersion '1.0.0', got '%s'", ServiceVersion)
	}

	if DataHours != 24*time.Hour {
		t.Errorf("Expected DataHours to be 24 hours")
	}

	if RequestTimeout != 30*time.Second {
		t.Errorf("Expected RequestTimeout to be 30 seconds")
	}
}

func TestWaitTimesHandler_MethodNotAllowed(t *testing.T) {
	// Note: This test would require a proper mock repository
	// For now, we'll skip the full handler test since it requires database setup
	t.Skip("Skipping handler test that requires database repository")
}

func TestBuildMeasuredWaits(t *testing.T) {
	base := time.Date(2026, 7, 1, 18, 0, 0, 0, time.UTC)
	tracked := map[string]bool{"ride-a": true, "ride-b": true}

	rollups := []models.MeasuredWaitRollupRecord{
		// ride-a: two buckets, deliberately out of order to prove the sort.
		{RideID: "ride-a", BucketStart: base, SampleCount: 9, WaitP25: 25, WaitP50: 30, WaitP75: 36, MeanConfidence: 0.8},
		{RideID: "ride-a", BucketStart: base.Add(30 * time.Minute), SampleCount: 11, WaitP25: 28, WaitP50: 34, WaitP75: 40, MeanConfidence: 0.82},
		// ride-b: single bucket.
		{RideID: "ride-b", BucketStart: base, SampleCount: 8, WaitP25: 40, WaitP50: 45, WaitP75: 52, MeanConfidence: 0.77},
		// untracked ride must be dropped.
		{RideID: "ride-x", BucketStart: base, SampleCount: 20, WaitP25: 5, WaitP50: 6, WaitP75: 7, MeanConfidence: 0.9},
	}

	grouped, latest := buildMeasuredWaits(rollups, tracked)

	if len(grouped) != 2 {
		t.Fatalf("grouped rides = %d, want 2 (untracked dropped)", len(grouped))
	}
	if _, ok := grouped["ride-x"]; ok {
		t.Errorf("untracked ride-x should not be present")
	}
	// ride-a newest bucket (18:30, P50 34) must sort first and drive the latest P50.
	if got := grouped["ride-a"][0].BucketStart; !got.Equal(base.Add(30 * time.Minute)) {
		t.Errorf("ride-a[0] bucket = %v, want newest 18:30", got)
	}
	if latest["ride-a"] != 34 {
		t.Errorf("latest P50 ride-a = %d, want 34", latest["ride-a"])
	}
	if latest["ride-b"] != 45 {
		t.Errorf("latest P50 ride-b = %d, want 45", latest["ride-b"])
	}
}

func TestBuildMeasuredWaitsEmpty(t *testing.T) {
	grouped, latest := buildMeasuredWaits(nil, map[string]bool{"ride-a": true})
	if len(grouped) != 0 || len(latest) != 0 {
		t.Errorf("empty rollups should yield empty maps, got %d/%d", len(grouped), len(latest))
	}
}

func TestBuildPredictions(t *testing.T) {
	base := time.Date(2026, 7, 1, 18, 0, 0, 0, time.UTC)
	tracked := map[string]bool{"ride-a": true, "ride-b": true}

	preds := []models.RidePredictionRecord{
		// ride-a: two horizons, deliberately out of order to prove the sort.
		{RideID: "ride-a", TargetTime: base.Add(60 * time.Minute), HorizonMin: 60, PredictedWait: 40, LowerWait: 33, UpperWait: 49, ModelVersion: "v0"},
		{RideID: "ride-a", TargetTime: base.Add(30 * time.Minute), HorizonMin: 30, PredictedWait: 35, LowerWait: 30, UpperWait: 42, ModelVersion: "v0"},
		// ride-b: single point.
		{RideID: "ride-b", TargetTime: base.Add(120 * time.Minute), HorizonMin: 120, PredictedWait: 55, LowerWait: 45, UpperWait: 66, ModelVersion: "v0"},
		// untracked ride must be dropped.
		{RideID: "ride-x", TargetTime: base, HorizonMin: 30, PredictedWait: 10, LowerWait: 8, UpperWait: 12, ModelVersion: "v0"},
	}

	grouped := buildPredictions(preds, tracked)

	if len(grouped) != 2 {
		t.Fatalf("grouped rides = %d, want 2 (untracked dropped)", len(grouped))
	}
	if _, ok := grouped["ride-x"]; ok {
		t.Errorf("untracked ride-x should not be present")
	}
	// ride-a earliest target (18:30) must sort first — a forward curve is ascending.
	if got := grouped["ride-a"][0].TargetTime; !got.Equal(base.Add(30 * time.Minute)) {
		t.Errorf("ride-a[0] target = %v, want earliest 18:30", got)
	}
	if grouped["ride-a"][1].PredictedWait != 40 {
		t.Errorf("ride-a[1] predicted = %d, want 40", grouped["ride-a"][1].PredictedWait)
	}
}

func TestBuildPredictionsEmpty(t *testing.T) {
	if grouped := buildPredictions(nil, map[string]bool{"ride-a": true}); len(grouped) != 0 {
		t.Errorf("empty predictions should yield empty map, got %d", len(grouped))
	}
}

// TestLiveWaitTimeMeasuredJSON locks the null-vs-value contract for measuredWait:
// no crowd data serializes as JSON null; a value serializes as the number.
func TestLiveWaitTimeMeasuredJSON(t *testing.T) {
	measured := 34
	cases := []struct {
		name         string
		measuredWait *int
		want         string
	}{
		{"no crowd data serializes measuredWait as null", nil, `"measuredWait":null`},
		{"with crowd data serializes the number", &measured, `"measuredWait":34`},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			entry := LiveWaitTimeEntry{
				RideID:       "ride-a",
				RideName:     "Big Thunder",
				MeasuredWait: tc.measuredWait,
				Status:       "OPERATING",
				LastUpdated:  time.Now(),
			}
			b, err := json.Marshal(entry)
			if err != nil {
				t.Fatalf("Failed to marshal LiveWaitTimeEntry: %v", err)
			}
			if !strings.Contains(string(b), tc.want) {
				t.Errorf("Expected JSON to contain %q, got %s", tc.want, string(b))
			}
		})
	}
}

// TestRideHistoryEntryJSON locks in the null-vs-0 distinction: a closed/no-standby
// snapshot must serialize waitTime as JSON null, while a walk-on stays 0.
func TestRideHistoryEntryJSON(t *testing.T) {
	walkOn := 0
	cases := []struct {
		name     string
		waitTime *int
		want     string
	}{
		{"closed ride serializes waitTime as null", nil, `"waitTime":null`},
		{"walk-on ride serializes waitTime as 0", &walkOn, `"waitTime":0`},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			entry := RideHistoryEntry{
				WaitTime:     tc.waitTime,
				Status:       "OPERATING",
				SnapshotTime: time.Now(),
			}

			b, err := json.Marshal(entry)
			if err != nil {
				t.Fatalf("Failed to marshal RideHistoryEntry: %v", err)
			}

			if !strings.Contains(string(b), tc.want) {
				t.Errorf("Expected JSON to contain %q, got %s", tc.want, string(b))
			}
		})
	}
}

func TestClampWindowHours(t *testing.T) {
	cases := []struct {
		rideID string
		in     int
		want   int
	}{
		{"", 0, 0},
		{"", 4, 4},
		{"", 200000, MaxWindowHoursAllRides},
		{"ride-1", 200000, MaxWindowHoursOneRide},
		{"ride-1", 24 * 30, 24 * 30},
		{"", -5, -5},
	}
	for _, c := range cases {
		if got := clampWindowHours(c.rideID, c.in); got != c.want {
			t.Errorf("clampWindowHours(%q, %d) = %d, want %d", c.rideID, c.in, got, c.want)
		}
	}
}
