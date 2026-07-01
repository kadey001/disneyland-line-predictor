package models

import (
	"fmt"
	"time"
)

// QueueEntryMethod enumerates how a guest entered a ride's queue.
type QueueEntryMethod string

const (
	EntryStandby       QueueEntryMethod = "STANDBY"
	EntryLightningLane QueueEntryMethod = "LIGHTNING_LANE"
	EntrySingleRider   QueueEntryMethod = "SINGLE_RIDER"
)

// Valid reports whether the entry method is a recognized value.
func (m QueueEntryMethod) Valid() bool {
	switch m {
	case EntryStandby, EntryLightningLane, EntrySingleRider:
		return true
	default:
		return false
	}
}

// MaxPlausibleWait is the upper bound for a plausible standby wait. Anything
// longer is treated as a sensing artifact and rejected at ingest.
const MaxPlausibleWait = 4 * time.Hour

// QueueObservationPayload is the finished-journey payload the mobile app POSTs
// to /observations. It never contains coordinates (data minimization).
// Mirrors QueueObservationPayload in packages/shared.
type QueueObservationPayload struct {
	RideID         string           `json:"rideId"`
	ParkID         string           `json:"parkId"`
	QueueEnteredAt time.Time        `json:"queueEnteredAt"`
	BoardedAt      time.Time        `json:"boardedAt"`
	Confidence     float64          `json:"confidence"`
	EntryMethod    QueueEntryMethod `json:"entryMethod"`
	DeviceHash     string           `json:"deviceHash"`
	AppVersion     string           `json:"appVersion"`
	Attestation    string           `json:"attestation,omitempty"`
}

// Validate performs basic plausibility checks (design doc §7.2). It deliberately
// does NOT confidence-gate — that happens later at rollup — but it does reject
// physically implausible journeys so junk never reaches storage.
func (p *QueueObservationPayload) Validate() error {
	if p.RideID == "" {
		return fmt.Errorf("rideId is required")
	}
	if p.ParkID == "" {
		return fmt.Errorf("parkId is required")
	}
	if p.DeviceHash == "" {
		return fmt.Errorf("deviceHash is required")
	}
	if !p.EntryMethod.Valid() {
		return fmt.Errorf("invalid entryMethod: %q", p.EntryMethod)
	}
	if p.Confidence < 0 || p.Confidence > 1 {
		return fmt.Errorf("confidence must be in [0,1], got %v", p.Confidence)
	}
	if p.QueueEnteredAt.IsZero() || p.BoardedAt.IsZero() {
		return fmt.Errorf("queueEnteredAt and boardedAt are required")
	}
	if !p.BoardedAt.After(p.QueueEnteredAt) {
		return fmt.Errorf("boardedAt must be after queueEnteredAt")
	}
	wait := p.BoardedAt.Sub(p.QueueEnteredAt)
	if wait > MaxPlausibleWait {
		return fmt.Errorf("measured wait %v exceeds plausible max %v", wait, MaxPlausibleWait)
	}
	return nil
}

// MeasuredSeconds returns the server-computed wait in seconds. The server always
// derives this from the timestamps rather than trusting any client-supplied value.
func (p *QueueObservationPayload) MeasuredSeconds() int {
	return int(p.BoardedAt.Sub(p.QueueEnteredAt).Seconds())
}

// QueueObservationRecord is the persisted queue_observation row.
type QueueObservationRecord struct {
	ID              int64     `json:"id"`
	RideID          string    `json:"rideId"`
	ParkID          string    `json:"parkId"`
	QueueEnteredAt  time.Time `json:"queueEnteredAt"`
	BoardedAt       time.Time `json:"boardedAt"`
	MeasuredSeconds int       `json:"measuredSeconds"`
	Confidence      float64   `json:"confidence"`
	EntryMethod     string    `json:"entryMethod"`
	DeviceHash      string    `json:"deviceHash"`
	AppVersion      *string   `json:"appVersion"`
	CreatedAt       time.Time `json:"createdAt"`
}
