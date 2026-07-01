package models

import (
	"math"
	"sort"
	"time"
)

// Rollup defaults (design doc §8). All are overridable per run; the docs put the
// stable-median threshold at ~8–15 clean standby journeys per bucket, and use a
// robust median/IQR — never a mean.
const (
	DefaultRollupBucket        = 30 * time.Minute
	DefaultRollupLookback      = 6 * time.Hour
	DefaultRollupMinSamples    = 8
	DefaultRollupMinConfidence = 0.5
	DefaultRollupMADThreshold  = 3.5
)

// ObservationForRollup is the minimal projection of a queue_observation row the
// rollup job needs. No coordinates, no device hash — just what the aggregation
// consumes.
type ObservationForRollup struct {
	RideID          string
	BoardedAt       time.Time
	MeasuredSeconds int
	Confidence      float64
}

// RollupParams controls one rollup run. Zero-valued fields are replaced with the
// defaults by Normalize, so a caller can pass a partial override.
type RollupParams struct {
	Bucket        time.Duration // width of each UTC time bucket
	Lookback      time.Duration // trailing window of journeys to (re)aggregate
	MinSamples    int           // min surviving journeys before a bucket is published
	MinConfidence float64       // drop journeys below this on-device confidence
	MADThreshold  float64       // modified z-score cutoff for outlier rejection
}

// Normalize replaces non-positive fields with their defaults. Note: passing 0
// for MinConfidence means "use the default", not "accept everything".
func (p RollupParams) Normalize() RollupParams {
	if p.Bucket <= 0 {
		p.Bucket = DefaultRollupBucket
	}
	if p.Lookback <= 0 {
		p.Lookback = DefaultRollupLookback
	}
	if p.MinSamples <= 0 {
		p.MinSamples = DefaultRollupMinSamples
	}
	if p.MinConfidence <= 0 {
		p.MinConfidence = DefaultRollupMinConfidence
	}
	if p.MADThreshold <= 0 {
		p.MADThreshold = DefaultRollupMADThreshold
	}
	return p
}

// RollupStats is the aggregated result for one bucket that cleared the gates.
// Waits are in minutes.
type RollupStats struct {
	SampleCount    int
	WaitP25        int
	WaitP50        int
	WaitP75        int
	MeanConfidence float64
}

// MeasuredWaitRollupRecord is a persisted measured_wait_rollup row (mirrors the
// Prisma model). Waits are in minutes; times are UTC.
type MeasuredWaitRollupRecord struct {
	RideID         string
	BucketStart    time.Time
	SampleCount    int
	WaitP50        int
	WaitP25        int
	WaitP75        int
	MeanConfidence float64
	ComputedAt     time.Time
}

// BucketStart truncates t to the start of its UTC bucket of width bucket. For
// widths that divide an hour/day evenly (15/30/60 min) this yields clean
// wall-clock boundaries (:00, :30, ...).
func BucketStart(t time.Time, bucket time.Duration) time.Time {
	return t.UTC().Truncate(bucket)
}

// ComputeRollup turns the raw standby observations that fall in one bucket into
// a robust rollup. It (1) drops low-confidence traces, (2) rejects outliers with
// a MAD-based modified z-score, (3) requires a minimum surviving sample count,
// then (4) computes the P25/P50/P75 wait in minutes and the mean confidence over
// the survivors. ok is false when the bucket fails a gate and must not be
// published (design doc §7.3, §8). It never uses the mean of the wait itself —
// only a robust median/IQR.
func ComputeRollup(obs []ObservationForRollup, p RollupParams) (RollupStats, bool) {
	p = p.Normalize()

	// (1) confidence gate
	kept := make([]ObservationForRollup, 0, len(obs))
	for _, o := range obs {
		if o.Confidence >= p.MinConfidence {
			kept = append(kept, o)
		}
	}
	if len(kept) < p.MinSamples {
		return RollupStats{}, false
	}

	waits := make([]float64, len(kept))
	for i, o := range kept {
		waits[i] = float64(o.MeasuredSeconds) / 60.0
	}

	// (2) MAD-based outlier rejection
	keep := madKeepMask(waits, p.MADThreshold)
	survWaits := make([]float64, 0, len(kept))
	var confSum float64
	for i := range kept {
		if keep[i] {
			survWaits = append(survWaits, waits[i])
			confSum += kept[i].Confidence
		}
	}

	// (3) min-sample gate on the survivors
	if len(survWaits) < p.MinSamples {
		return RollupStats{}, false
	}

	// (4) robust percentiles (minutes)
	sort.Float64s(survWaits)
	return RollupStats{
		SampleCount:    len(survWaits),
		WaitP25:        roundMinutes(percentileSorted(survWaits, 0.25)),
		WaitP50:        roundMinutes(percentileSorted(survWaits, 0.50)),
		WaitP75:        roundMinutes(percentileSorted(survWaits, 0.75)),
		MeanConfidence: confSum / float64(len(survWaits)),
	}, true
}

// BuildRollups groups standby observations into (ride, bucket) rollups and
// returns only the buckets that clear the gates, ready to upsert. Pure and
// deterministic — the service layer only supplies observations and persists the
// result. computedAt stamps each row.
func BuildRollups(obs []ObservationForRollup, p RollupParams, computedAt time.Time) []MeasuredWaitRollupRecord {
	p = p.Normalize()

	type key struct {
		rideID string
		bucket time.Time
	}
	groups := make(map[key][]ObservationForRollup)
	for _, o := range obs {
		k := key{rideID: o.RideID, bucket: BucketStart(o.BoardedAt, p.Bucket)}
		groups[k] = append(groups[k], o)
	}

	records := make([]MeasuredWaitRollupRecord, 0, len(groups))
	for k, g := range groups {
		stats, ok := ComputeRollup(g, p)
		if !ok {
			continue
		}
		records = append(records, MeasuredWaitRollupRecord{
			RideID:         k.rideID,
			BucketStart:    k.bucket,
			SampleCount:    stats.SampleCount,
			WaitP50:        stats.WaitP50,
			WaitP25:        stats.WaitP25,
			WaitP75:        stats.WaitP75,
			MeanConfidence: stats.MeanConfidence,
			ComputedAt:     computedAt,
		})
	}

	// Map iteration is random; sort for deterministic output (ride, then bucket).
	sort.Slice(records, func(i, j int) bool {
		if records[i].RideID != records[j].RideID {
			return records[i].RideID < records[j].RideID
		}
		return records[i].BucketStart.Before(records[j].BucketStart)
	})
	return records
}

// madKeepMask returns a per-element mask of which values survive MAD-based
// outlier rejection. It uses the Iglewicz–Hoaglin modified z-score
// (0.6745 * (x-median) / MAD); values with |z| > threshold are rejected. When
// the MAD is zero (e.g. many identical values) nothing is rejected — the spread
// is genuinely tight, so every point is "typical".
func madKeepMask(values []float64, threshold float64) []bool {
	n := len(values)
	mask := make([]bool, n)
	if n == 0 {
		return mask
	}

	sorted := append([]float64(nil), values...)
	sort.Float64s(sorted)
	med := medianSorted(sorted)

	absdev := make([]float64, n)
	for i, v := range values {
		absdev[i] = math.Abs(v - med)
	}
	sort.Float64s(absdev)
	mad := medianSorted(absdev)

	if mad == 0 {
		for i := range mask {
			mask[i] = true
		}
		return mask
	}

	for i, v := range values {
		z := 0.6745 * (v - med) / mad
		mask[i] = math.Abs(z) <= threshold
	}
	return mask
}

// medianSorted returns the median of an ascending-sorted slice (len >= 1).
func medianSorted(sorted []float64) float64 {
	n := len(sorted)
	mid := n / 2
	if n%2 == 1 {
		return sorted[mid]
	}
	return (sorted[mid-1] + sorted[mid]) / 2
}

// percentileSorted returns the q-quantile (q in [0,1]) of an ascending-sorted
// slice using linear interpolation between closest ranks ("type 7", NumPy's
// default).
func percentileSorted(sorted []float64, q float64) float64 {
	n := len(sorted)
	if n == 0 {
		return 0
	}
	if n == 1 {
		return sorted[0]
	}
	pos := q * float64(n-1)
	lo := int(math.Floor(pos))
	hi := int(math.Ceil(pos))
	if lo == hi {
		return sorted[lo]
	}
	frac := pos - float64(lo)
	return sorted[lo] + frac*(sorted[hi]-sorted[lo])
}

func roundMinutes(v float64) int {
	return int(math.Round(v))
}
