// Shared domain types for the Line Magic web and mobile clients.
// These mirror the JSON returned by the Go `wait-times-api` service
// (see go-services/wait-times-api). Keep in sync with that service.

export type RideType = 'ATTRACTION' | 'SHOW' | 'RESTAURANT';
export type RideStatus = 'OPERATING' | 'CLOSED';

export interface ForecastEntry {
  percentage: number;
  waitTime: number;
  time: string; // ISO date string
}

// A ride's current live wait, as served by /wait-times.
export interface LiveWaitTimeEntry {
  rideId: string;
  rideName: string;
  // null = closed / no standby reported (distinct from a 0-min walk-on)
  waitTime: number | null;
  // Latest crowdsourced measured wait (rollup P50, minutes) — the "actual"
  // counterpart to the posted waitTime. null/absent when there is no crowd
  // data for the ride yet (or an API version that predates the rollup join).
  measuredWait?: number | null;
  status: string;
  lastUpdated: string; // ISO date string
  forecast?: ForecastEntry[];
}

// A single historical snapshot for a ride.
export interface RideHistoryEntry {
  // null = closed / no standby reported at this snapshot
  waitTime: number | null;
  status?: string;
  snapshotTime: string; // ISO date string
}

// One crowdsourced measured-wait bucket — the "actual" time series that
// parallels RideHistoryEntry. Waits are in minutes (see the rollup job).
export interface MeasuredWaitEntry {
  bucketStart: string; // ISO date string (UTC bucket start)
  waitP50: number;
  waitP25: number;
  waitP75: number;
  sampleCount: number;
  meanConfidence: number; // 0..1
}

export interface AttractionAtlasEntry {
  rideId: string;
  rideName: string;
}

export interface ParkAtlasEntry {
  parkId: string;
  parkName: string;
  rides: AttractionAtlasEntry[];
}

// One forward model-forecast point for a ride (from ride_prediction): the
// predicted posted wait at a future target time, with a P25/P75 band. Minutes.
export interface PredictionEntry {
  targetTime: string; // ISO date string (UTC)
  horizonMin: number;
  predictedWait: number;
  lowerWait: number;
  upperWait: number;
  modelVersion: string;
}

export type GroupedRidesHistory = Record<string, RideHistoryEntry[]>;

// Crowdsourced measured-wait series, keyed by rideId (parallel to
// GroupedRidesHistory). Empty/absent until rollups exist for a ride.
export type GroupedMeasuredWaits = Record<string, MeasuredWaitEntry[]>;

// Forward model forecast per ride (from ride_prediction), keyed by rideId and
// ordered by targetTime. Absent until the batch predict job has run for a ride.
export type GroupedPredictions = Record<string, PredictionEntry[]>;

// The full response shape of GET/POST /wait-times.
export interface WaitTimesResponse {
  liveWaitTime: LiveWaitTimeEntry[];
  attractionAtlas: ParkAtlasEntry[];
  groupedRidesHistory: GroupedRidesHistory;
  // Present once the API is deployed with the rollup join; optional so clients
  // stay compatible with an older API that omits it.
  groupedMeasuredWaits?: GroupedMeasuredWaits;
  // Present once the API is deployed with the prediction join; optional for
  // the same backward-compatibility reason.
  groupedPredictions?: GroupedPredictions;
}

// --- Crowdsourced sensing (forward-looking; see docs/crowdsourced-wait-times-design.md §7.2) ---

export type QueueEntryMethod = 'STANDBY' | 'LIGHTNING_LANE' | 'SINGLE_RIDER';

// The finished-journey payload the mobile app POSTs to /observations.
// No coordinates are ever included (data minimization).
export interface QueueObservationPayload {
  rideId: string;
  parkId: string;
  queueEnteredAt: string; // ISO date string
  boardedAt: string; // ISO date string
  confidence: number; // 0..1 on-device fused score
  entryMethod: QueueEntryMethod;
  deviceHash: string; // rotating salted hash — not an identity
  appVersion: string;
  attestation?: string; // Play Integrity / App Attest token
}
