package service

import (
	"context"
	"errors"
	"go-services/shared/models"
	"testing"
	"time"
)

// noopLogger satisfies Logger without printing during tests.
type noopLogger struct{}

func (noopLogger) Infof(string, ...interface{})  {}
func (noopLogger) Debugf(string, ...interface{}) {}
func (noopLogger) Warnf(string, ...interface{})  {}
func (noopLogger) Errorf(string, ...interface{}) {}
func (noopLogger) Fatalf(string, ...interface{}) {}
func (noopLogger) Fatal(...interface{})          {}

// fakeStore records what the service asks of it and returns canned data.
type fakeStore struct {
	obs        []models.ObservationForRollup
	getErr     error
	upsertErr  error
	gotSince   time.Time
	gotRecords []models.MeasuredWaitRollupRecord
}

func (f *fakeStore) GetStandbyObservationsSince(_ context.Context, since time.Time) ([]models.ObservationForRollup, error) {
	f.gotSince = since
	return f.obs, f.getErr
}

func (f *fakeStore) UpsertRollups(_ context.Context, records []models.MeasuredWaitRollupRecord) (int, error) {
	f.gotRecords = records
	if f.upsertErr != nil {
		return 0, f.upsertErr
	}
	return len(records), nil
}

func (f *fakeStore) HealthCheck(context.Context) error { return nil }

func standbyObs(ride string, boarded time.Time, waitMin int) models.ObservationForRollup {
	return models.ObservationForRollup{RideID: ride, BoardedAt: boarded, MeasuredSeconds: waitMin * 60, Confidence: 0.9}
}

func TestRollupServiceRun(t *testing.T) {
	now := time.Date(2026, 7, 1, 19, 5, 0, 0, time.UTC)
	bucket := time.Date(2026, 7, 1, 18, 30, 0, 0, time.UTC)

	var obs []models.ObservationForRollup
	for i := 0; i < 10; i++ {
		obs = append(obs, standbyObs("ride-a", bucket.Add(time.Duration(i)*time.Minute), 30))
	}
	store := &fakeStore{obs: obs}
	svc := NewRollupService(store, noopLogger{})

	result, err := svc.Run(context.Background(), models.RollupParams{}, now)
	if err != nil {
		t.Fatalf("Run() error: %v", err)
	}

	// Window start is snapped down to a 30-min boundary, 6h before now (13:00).
	wantStart := time.Date(2026, 7, 1, 13, 0, 0, 0, time.UTC)
	if !store.gotSince.Equal(wantStart) {
		t.Errorf("queried since = %v, want snapped %v", store.gotSince, wantStart)
	}
	if !result.WindowStart.Equal(wantStart) {
		t.Errorf("WindowStart = %v, want %v", result.WindowStart, wantStart)
	}
	if !result.WindowEnd.Equal(now) {
		t.Errorf("WindowEnd = %v, want %v", result.WindowEnd, now)
	}
	if result.ObservationsScanned != 10 {
		t.Errorf("ObservationsScanned = %d, want 10", result.ObservationsScanned)
	}
	if result.BucketsPublished != 1 {
		t.Errorf("BucketsPublished = %d, want 1", result.BucketsPublished)
	}
	if len(store.gotRecords) != 1 || store.gotRecords[0].RideID != "ride-a" {
		t.Fatalf("upserted records = %+v, want one ride-a rollup", store.gotRecords)
	}
	if !store.gotRecords[0].BucketStart.Equal(bucket) {
		t.Errorf("rollup bucket = %v, want %v", store.gotRecords[0].BucketStart, bucket)
	}
	if !store.gotRecords[0].ComputedAt.Equal(now) {
		t.Errorf("rollup computedAt = %v, want %v", store.gotRecords[0].ComputedAt, now)
	}
}

func TestRollupServiceRunGetError(t *testing.T) {
	store := &fakeStore{getErr: errors.New("db down")}
	svc := NewRollupService(store, noopLogger{})
	if _, err := svc.Run(context.Background(), models.RollupParams{}, time.Now()); err == nil {
		t.Errorf("expected error when observation load fails")
	}
	if store.gotRecords != nil {
		t.Errorf("should not upsert when load fails")
	}
}

func TestRollupServiceRunUpsertError(t *testing.T) {
	now := time.Now().UTC()
	var obs []models.ObservationForRollup
	for i := 0; i < 10; i++ {
		obs = append(obs, standbyObs("ride-a", now.Add(-time.Hour), 30))
	}
	store := &fakeStore{obs: obs, upsertErr: errors.New("write failed")}
	svc := NewRollupService(store, noopLogger{})
	if _, err := svc.Run(context.Background(), models.RollupParams{}, now); err == nil {
		t.Errorf("expected error when upsert fails")
	}
}
