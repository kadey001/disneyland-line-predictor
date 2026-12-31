import type { QueueEntryMethod } from '../types';

// Sensing-core types for the on-device queue detection state machine
// (design doc §5.3). This layer is pure, event-driven TS: the native side
// (transistorsoft geofence callbacks, the accel DSP modules) translates raw
// sensor data into these abstract events; the state machine only decides.
// Timestamps are epoch milliseconds throughout.

/**
 * Battery tiers from design doc §5.5. The machine emits SET_TIER effects and
 * the native glue turns sensors on/off accordingly:
 *   1 — always-on: OS activity recognition + geofence region monitoring
 *   2 — on geofence-enter: high-rate GPS + accelerometer
 *   3 — on stop-and-go detected: accel burst capture for the boarding fingerprint
 */
export type SensingTier = 1 | 2 | 3;

export type SensingEvent =
  /** Entered a known ride-queue geofence polygon. */
  | { type: 'GEOFENCE_ENTER'; rideId: string; parkId: string; at: number }
  /** Left the ride-queue geofence polygon. */
  | { type: 'GEOFENCE_EXIT'; rideId: string; at: number }
  /**
   * The motion classifier confirmed the stop-and-go queue signature
   * (autocorrelated advance-then-hold, §5.2). strength is the classifier's
   * 0..1 score.
   */
  | { type: 'PERIODICITY_CONFIRMED'; at: number; strength: number }
  /** Candidate ride-vehicle vibration fingerprint detected (burst analysis started). */
  | { type: 'VIBRATION_DETECTED'; at: number; strength: number }
  /** Sustained ride-vehicle motion confirmed — the journey terminator. */
  | { type: 'VIBRATION_SUSTAINED'; at: number; strength: number }
  /** Burst analysis concluded the candidate vibration was NOT a ride vehicle. */
  | { type: 'VIBRATION_REJECTED'; at: number }
  /** Periodic heartbeat so the machine can enforce dwell timeouts. */
  | { type: 'TICK'; at: number };

/**
 * Resting phases. COMPLETED (§5.3) is transient — the journey is emitted and
 * the machine returns to IDLE within the same reduction, so it never rests.
 */
export type SensingPhase = 'IDLE' | 'NEAR_QUEUE' | 'IN_QUEUE' | 'BOARDING';

export interface SensingState {
  phase: SensingPhase;
  /** Ride/park the machine is anchored to (null in IDLE). */
  rideId: string | null;
  parkId: string | null;
  /** When the queue geofence was entered (NEAR_QUEUE anchor). */
  enteredGeofenceAt: number | null;
  /** NEAR_QUEUE→IN_QUEUE transition time — the journey's queueEnteredAt (§5.3). */
  queueEnteredAt: number | null;
  /** IN_QUEUE→BOARDING candidate time — becomes boardedAt when confirmed. */
  boardingCandidateAt: number | null;
  /** Best stop-and-go classifier score seen this journey (0..1). */
  periodicityStrength: number;
  /** Best vibration fingerprint score seen this journey (0..1). */
  vibrationStrength: number;
}

export const INITIAL_SENSING_STATE: SensingState = {
  phase: 'IDLE',
  rideId: null,
  parkId: null,
  enteredGeofenceAt: null,
  queueEnteredAt: null,
  boardingCandidateAt: null,
  periodicityStrength: 0,
  vibrationStrength: 0,
};

/** A finished, plausible journey ready to be turned into an upload payload. */
export interface SensedJourney {
  rideId: string;
  parkId: string;
  queueEnteredAt: string; // ISO
  boardedAt: string; // ISO
  measuredMinutes: number;
  confidence: number; // 0..1 fused score
  entryMethod: QueueEntryMethod;
}

export type AbandonReason =
  /** Left the queue geofence before boarding (bailed, or a Lightning Lane walk-through). */
  | 'left_geofence'
  /** Dwelled in queue longer than the plausibility cap — treated as a sensing artifact. */
  | 'max_dwell_exceeded'
  /** Boarding confirmed but the wait was too short to be a real journey (sensor noise). */
  | 'implausibly_short';

export type SensingEffect =
  | { type: 'EMIT_JOURNEY'; journey: SensedJourney }
  | { type: 'SET_TIER'; tier: SensingTier }
  /** A tracked journey ended without a valid emit — surfaced for logging/self-labeling. */
  | { type: 'JOURNEY_ABANDONED'; rideId: string; reason: AbandonReason };

export interface SensingConfig {
  /** Max time in NEAR_QUEUE without the queue signature before de-escalating (battery bound, §5.5). */
  nearQueueTimeoutMs: number;
  /** Max plausible queue dwell — mirrors the server's MaxPlausibleWait (4h). */
  maxQueueDwellMs: number;
  /** How long a candidate vibration may wait for sustained confirmation before reverting. */
  boardingConfirmTimeoutMs: number;
  /** Journeys shorter than this are sensor noise and are dropped. */
  minJourneyMs: number;
  /** Entry-method tagging (§5.7): LL journeys are primarily identified by short duration. */
  llMaxWaitMinutes: number; // absolute cap for a Lightning Lane-tagged wait
  llMaxFractionOfPosted: number; // measured must also be under this fraction of posted
  llMinPostedMinutes: number; // only tag LL when the posted standby was at least this long
}

export const DEFAULT_SENSING_CONFIG: SensingConfig = {
  nearQueueTimeoutMs: 30 * 60_000,
  maxQueueDwellMs: 4 * 60 * 60_000,
  boardingConfirmTimeoutMs: 90_000,
  minJourneyMs: 60_000,
  llMaxWaitMinutes: 12,
  llMaxFractionOfPosted: 0.35,
  llMinPostedMinutes: 25,
};

/**
 * Optional context the reducer may use when assembling a journey. postedWait
 * lets entry-method tagging compare the measured wait against the posted
 * standby at boarding time (§5.7); return null when unknown.
 */
export interface SensingContext {
  postedWaitMinutes?: (rideId: string) => number | null;
}
