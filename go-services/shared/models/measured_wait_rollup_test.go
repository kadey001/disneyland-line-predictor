package models

import (
	"testing"
	"time"
)

func TestBucketStart(t *testing.T) {
	tests := []struct {
		name   string
		in     time.Time
		bucket time.Duration
		want   time.Time
	}{
		{
			name:   "30min floor to :00",
			in:     time.Date(2026, 7, 1, 18, 12, 45, 0, time.UTC),
			bucket: 30 * time.Minute,
			want:   time.Date(2026, 7, 1, 18, 0, 0, 0, time.UTC),
		},
		{
			name:   "30min floor to :30",
			in:     time.Date(2026, 7, 1, 18, 59, 0, 0, time.UTC),
			bucket: 30 * time.Minute,
			want:   time.Date(2026, 7, 1, 18, 30, 0, 0, time.UTC),
		},
		{
			name:   "on the boundary is unchanged",
			in:     time.Date(2026, 7, 1, 18, 30, 0, 0, time.UTC),
			bucket: 30 * time.Minute,
			want:   time.Date(2026, 7, 1, 18, 30, 0, 0, time.UTC),
		},
		{
			name:   "60min bucket",
			in:     time.Date(2026, 7, 1, 18, 45, 0, 0, time.UTC),
			bucket: time.Hour,
			want:   time.Date(2026, 7, 1, 18, 0, 0, 0, time.UTC),
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := BucketStart(tt.in, tt.bucket); !got.Equal(tt.want) {
				t.Errorf("BucketStart() = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestBucketStartConvertsToUTC(t *testing.T) {
	loc := time.FixedZone("PDT", -7*3600)
	// 18:12 PDT == 01:12 UTC next day; the 30-min bucket floors in UTC.
	in := time.Date(2026, 7, 1, 18, 12, 0, 0, loc)
	got := BucketStart(in, 30*time.Minute)
	want := time.Date(2026, 7, 2, 1, 0, 0, 0, time.UTC)
	if !got.Equal(want) {
		t.Errorf("BucketStart() = %v, want %v", got, want)
	}
}

func TestMedianSorted(t *testing.T) {
	tests := []struct {
		name   string
		sorted []float64
		want   float64
	}{
		{"single", []float64{5}, 5},
		{"odd", []float64{1, 2, 3}, 2},
		{"even", []float64{1, 2, 3, 4}, 2.5},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := medianSorted(tt.sorted); got != tt.want {
				t.Errorf("medianSorted(%v) = %v, want %v", tt.sorted, got, tt.want)
			}
		})
	}
}

func TestPercentileSorted(t *testing.T) {
	sorted := []float64{10, 20, 30, 40} // n=4, positions scale by (n-1)=3
	tests := []struct {
		q    float64
		want float64
	}{
		{0.0, 10},
		{0.25, 17.5}, // pos 0.75 -> 10 + 0.75*10
		{0.50, 25},   // pos 1.5  -> 20 + 0.5*10
		{0.75, 32.5}, // pos 2.25 -> 30 + 0.25*10
		{1.0, 40},
	}
	for _, tt := range tests {
		if got := percentileSorted(sorted, tt.q); got != tt.want {
			t.Errorf("percentileSorted(q=%v) = %v, want %v", tt.q, got, tt.want)
		}
	}

	if got := percentileSorted(nil, 0.5); got != 0 {
		t.Errorf("percentileSorted(empty) = %v, want 0", got)
	}
	if got := percentileSorted([]float64{7}, 0.9); got != 7 {
		t.Errorf("percentileSorted(single) = %v, want 7", got)
	}
}

func TestMADKeepMask(t *testing.T) {
	// A tight cluster around 30 with one gross outlier at 300.
	values := []float64{28, 29, 30, 30, 31, 32, 300}
	mask := madKeepMask(values, DefaultRollupMADThreshold)
	for i, v := range values {
		wantKeep := v != 300
		if mask[i] != wantKeep {
			t.Errorf("value %v: keep=%v, want %v", v, mask[i], wantKeep)
		}
	}
}

func TestMADKeepMaskZeroMADKeepsAll(t *testing.T) {
	// Identical values -> MAD is 0 -> nothing is rejected.
	values := []float64{30, 30, 30, 30, 30}
	mask := madKeepMask(values, DefaultRollupMADThreshold)
	for i := range values {
		if !mask[i] {
			t.Errorf("index %d rejected; zero-MAD set should keep all", i)
		}
	}
}

// makeObs builds n observations at a fixed wait/confidence for one ride+time.
func makeObs(n, waitMin int, conf float64) []ObservationForRollup {
	obs := make([]ObservationForRollup, n)
	boarded := time.Date(2026, 7, 1, 18, 5, 0, 0, time.UTC)
	for i := range obs {
		obs[i] = ObservationForRollup{
			RideID:          "ride-a",
			BoardedAt:       boarded,
			MeasuredSeconds: waitMin * 60,
			Confidence:      conf,
		}
	}
	return obs
}

func TestComputeRollupBelowMinSamples(t *testing.T) {
	obs := makeObs(5, 30, 0.9) // fewer than default MinSamples (8)
	if _, ok := ComputeRollup(obs, RollupParams{}); ok {
		t.Errorf("expected ok=false below min samples")
	}
}

func TestComputeRollupConfidenceGate(t *testing.T) {
	// 6 high-confidence + 6 low-confidence; only the 6 high survive, which is
	// below the default MinSamples of 8 -> not published.
	obs := append(makeObs(6, 30, 0.9), makeObs(6, 30, 0.2)...)
	if _, ok := ComputeRollup(obs, RollupParams{}); ok {
		t.Errorf("expected ok=false when confidence gate drops below min samples")
	}

	// Lower the confidence floor so all 12 survive.
	stats, ok := ComputeRollup(obs, RollupParams{MinConfidence: 0.1})
	if !ok {
		t.Fatalf("expected ok=true with low confidence floor")
	}
	if stats.SampleCount != 12 {
		t.Errorf("SampleCount = %d, want 12", stats.SampleCount)
	}
}

func TestComputeRollupPercentilesAndOutlierRejection(t *testing.T) {
	// 10 clean journeys near 30 min + 2 gross outliers that MAD should reject.
	var obs []ObservationForRollup
	for _, m := range []int{28, 29, 29, 30, 30, 30, 31, 31, 32, 33} {
		obs = append(obs, makeObs(1, m, 0.8)...)
	}
	obs = append(obs, makeObs(1, 200, 0.8)...) // outlier
	obs = append(obs, makeObs(1, 1, 0.8)...)   // outlier

	stats, ok := ComputeRollup(obs, RollupParams{})
	if !ok {
		t.Fatalf("expected ok=true")
	}
	if stats.SampleCount != 10 {
		t.Errorf("SampleCount = %d, want 10 (outliers rejected)", stats.SampleCount)
	}
	// Median of the 10 clean values (28,29,29,30,30,30,31,31,32,33) is 30.
	if stats.WaitP50 != 30 {
		t.Errorf("WaitP50 = %d, want 30", stats.WaitP50)
	}
	if stats.WaitP25 > stats.WaitP50 || stats.WaitP50 > stats.WaitP75 {
		t.Errorf("expected P25 <= P50 <= P75, got %d/%d/%d", stats.WaitP25, stats.WaitP50, stats.WaitP75)
	}
	if stats.MeanConfidence < 0.79 || stats.MeanConfidence > 0.81 {
		t.Errorf("MeanConfidence = %v, want ~0.8", stats.MeanConfidence)
	}
}

func TestBuildRollupsGroupsByRideAndBucket(t *testing.T) {
	computedAt := time.Date(2026, 7, 1, 19, 0, 0, 0, time.UTC)
	bucketA := time.Date(2026, 7, 1, 18, 0, 0, 0, time.UTC)
	bucketB := time.Date(2026, 7, 1, 18, 30, 0, 0, time.UTC)

	mk := func(ride string, boarded time.Time, waitMin int) ObservationForRollup {
		return ObservationForRollup{RideID: ride, BoardedAt: boarded, MeasuredSeconds: waitMin * 60, Confidence: 0.9}
	}

	var obs []ObservationForRollup
	// ride-a, bucket A: 8 samples -> published
	for i := 0; i < 8; i++ {
		obs = append(obs, mk("ride-a", bucketA.Add(time.Duration(i)*time.Minute), 30))
	}
	// ride-a, bucket B: only 3 samples -> gated out
	for i := 0; i < 3; i++ {
		obs = append(obs, mk("ride-a", bucketB.Add(time.Duration(i)*time.Minute), 25))
	}
	// ride-b, bucket A: 9 samples -> published
	for i := 0; i < 9; i++ {
		obs = append(obs, mk("ride-b", bucketA.Add(time.Duration(i)*time.Minute), 45))
	}

	recs := BuildRollups(obs, RollupParams{}, computedAt)
	if len(recs) != 2 {
		t.Fatalf("got %d rollups, want 2 (thin bucket gated out)", len(recs))
	}
	// Deterministic order: ride-a before ride-b.
	if recs[0].RideID != "ride-a" || !recs[0].BucketStart.Equal(bucketA) {
		t.Errorf("rec[0] = %s @ %v, want ride-a @ %v", recs[0].RideID, recs[0].BucketStart, bucketA)
	}
	if recs[1].RideID != "ride-b" || !recs[1].BucketStart.Equal(bucketA) {
		t.Errorf("rec[1] = %s @ %v, want ride-b @ %v", recs[1].RideID, recs[1].BucketStart, bucketA)
	}
	if recs[0].WaitP50 != 30 || recs[1].WaitP50 != 45 {
		t.Errorf("WaitP50s = %d/%d, want 30/45", recs[0].WaitP50, recs[1].WaitP50)
	}
	if !recs[0].ComputedAt.Equal(computedAt) {
		t.Errorf("ComputedAt = %v, want %v", recs[0].ComputedAt, computedAt)
	}
}

func TestBuildRollupsEmpty(t *testing.T) {
	if recs := BuildRollups(nil, RollupParams{}, time.Now()); len(recs) != 0 {
		t.Errorf("BuildRollups(nil) = %d records, want 0", len(recs))
	}
}

func TestRollupParamsNormalize(t *testing.T) {
	got := RollupParams{}.Normalize()
	if got.Bucket != DefaultRollupBucket || got.Lookback != DefaultRollupLookback ||
		got.MinSamples != DefaultRollupMinSamples || got.MinConfidence != DefaultRollupMinConfidence ||
		got.MADThreshold != DefaultRollupMADThreshold {
		t.Errorf("Normalize() of zero value = %+v, want all defaults", got)
	}

	custom := RollupParams{Bucket: time.Hour, Lookback: 12 * time.Hour, MinSamples: 3, MinConfidence: 0.7, MADThreshold: 2.5}
	if got := custom.Normalize(); got != custom {
		t.Errorf("Normalize() mutated explicit values: %+v", got)
	}
}
