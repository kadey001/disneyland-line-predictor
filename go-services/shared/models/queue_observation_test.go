package models

import (
	"testing"
	"time"
)

func validPayload() QueueObservationPayload {
	entered := time.Date(2026, 7, 1, 18, 0, 0, 0, time.UTC)
	return QueueObservationPayload{
		RideID:         "9167db1d-e5e7-46da-a07f-ae30a87bc4c4",
		ParkID:         "7340550b-c14d-4def-80bb-acdb51d49a66",
		QueueEnteredAt: entered,
		BoardedAt:      entered.Add(37 * time.Minute),
		Confidence:     0.82,
		EntryMethod:    EntryStandby,
		DeviceHash:     "abc123",
		AppVersion:     "0.1.0",
	}
}

func TestValidate(t *testing.T) {
	tests := []struct {
		name    string
		mutate  func(p *QueueObservationPayload)
		wantErr bool
	}{
		{"valid", func(p *QueueObservationPayload) {}, false},
		{"missing rideId", func(p *QueueObservationPayload) { p.RideID = "" }, true},
		{"missing parkId", func(p *QueueObservationPayload) { p.ParkID = "" }, true},
		{"missing deviceHash", func(p *QueueObservationPayload) { p.DeviceHash = "" }, true},
		{"invalid entryMethod", func(p *QueueObservationPayload) { p.EntryMethod = "VIP" }, true},
		{"lightning lane is valid", func(p *QueueObservationPayload) { p.EntryMethod = EntryLightningLane }, false},
		{"confidence below range", func(p *QueueObservationPayload) { p.Confidence = -0.1 }, true},
		{"confidence above range", func(p *QueueObservationPayload) { p.Confidence = 1.5 }, true},
		{"confidence at bounds", func(p *QueueObservationPayload) { p.Confidence = 0 }, false},
		{"zero timestamps", func(p *QueueObservationPayload) { p.QueueEnteredAt = time.Time{}; p.BoardedAt = time.Time{} }, true},
		{"boarded before entered", func(p *QueueObservationPayload) {
			p.QueueEnteredAt, p.BoardedAt = p.BoardedAt, p.QueueEnteredAt
		}, true},
		{"boarded equals entered", func(p *QueueObservationPayload) { p.BoardedAt = p.QueueEnteredAt }, true},
		{"wait exceeds max", func(p *QueueObservationPayload) {
			p.BoardedAt = p.QueueEnteredAt.Add(MaxPlausibleWait + time.Minute)
		}, true},
		{"wait at max is ok", func(p *QueueObservationPayload) {
			p.BoardedAt = p.QueueEnteredAt.Add(MaxPlausibleWait)
		}, false},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			p := validPayload()
			tt.mutate(&p)
			err := p.Validate()
			if (err != nil) != tt.wantErr {
				t.Errorf("Validate() error = %v, wantErr %v", err, tt.wantErr)
			}
		})
	}
}

func TestMeasuredSeconds(t *testing.T) {
	p := validPayload()
	if got := p.MeasuredSeconds(); got != 37*60 {
		t.Errorf("MeasuredSeconds() = %d, want %d", got, 37*60)
	}
}

func TestCheckObservationRate(t *testing.T) {
	tests := []struct {
		name          string
		hourCount     int
		dayCount      int
		wantAllowed   bool
		wantRetrySecs float64
	}{
		{"fresh device", 0, 0, true, 0},
		{"under both caps", MaxObservationsPerHour - 1, MaxObservationsPerDay - 1, true, 0},
		{"at hourly cap", MaxObservationsPerHour, MaxObservationsPerHour, false, 3600},
		{"at daily cap", 0, MaxObservationsPerDay, false, 86400},
		{"daily cap wins over hourly", MaxObservationsPerHour, MaxObservationsPerDay, false, 86400},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := CheckObservationRate(tt.hourCount, tt.dayCount)
			if got.Allowed != tt.wantAllowed {
				t.Errorf("Allowed = %v, want %v", got.Allowed, tt.wantAllowed)
			}
			if !tt.wantAllowed && got.RetryAfter.Seconds() != tt.wantRetrySecs {
				t.Errorf("RetryAfter = %v, want %vs", got.RetryAfter, tt.wantRetrySecs)
			}
		})
	}
}

func TestEntryMethodValid(t *testing.T) {
	valid := []QueueEntryMethod{EntryStandby, EntryLightningLane, EntrySingleRider}
	for _, m := range valid {
		if !m.Valid() {
			t.Errorf("%q should be valid", m)
		}
	}
	for _, m := range []QueueEntryMethod{"", "STAND_BY", "vip"} {
		if m.Valid() {
			t.Errorf("%q should be invalid", m)
		}
	}
}
