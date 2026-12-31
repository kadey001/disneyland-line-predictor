import type { QueueEntryMethod } from '../types';
import {
  DEFAULT_SENSING_CONFIG,
  INITIAL_SENSING_STATE,
  type SensedJourney,
  type SensingConfig,
  type SensingContext,
  type SensingEffect,
  type SensingEvent,
  type SensingState,
} from './types';

// The on-device queue detection state machine (design doc §5.3), as a pure
// reducer: (state, event) -> { state, effects }. No timers, no I/O — dwell
// timeouts are enforced via injected TICK events, so every transition is
// deterministic and unit-testable with recorded fixture traces (§9 workstream H).
//
//   IDLE --geofence-enter--> NEAR_QUEUE --periodicity--> IN_QUEUE
//     --vibration--> BOARDING --sustained--> (emit journey) --> IDLE
//
// queueEnteredAt = NEAR_QUEUE→IN_QUEUE time; boardedAt = IN_QUEUE→BOARDING
// candidate time (confirmed by VIBRATION_SUSTAINED). Measured wait = diff.

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * v1 fused confidence heuristic. Geofence-gated journey shape alone is worth a
 * small base; the stop-and-go signature and the boarding fingerprint add the
 * rest, with vibration weighted highest — it is the physically most distinctive
 * signal (§5.4). Replaced by a learned score once self-labeled data exists.
 */
export function fuseConfidence(periodicityStrength: number, vibrationStrength: number): number {
  return clamp01(0.2 + 0.35 * clamp01(periodicityStrength) + 0.45 * clamp01(vibrationStrength));
}

/**
 * Entry-method tagging (§5.7): Lightning Lane / single-rider journeys are
 * identified primarily by short duration relative to the posted standby.
 * Conservative on purpose — mistagging a genuine standby journey as LL removes
 * a good sample from the medians, so LL requires a decisively short wait AND a
 * meaningful posted wait to compare against. SINGLE_RIDER is indistinguishable
 * from LL in v1 (entrances are within GPS error of each other) and is never
 * produced here.
 */
export function classifyEntryMethod(
  measuredMinutes: number,
  postedMinutes: number | null,
  config: SensingConfig = DEFAULT_SENSING_CONFIG,
): QueueEntryMethod {
  if (
    postedMinutes !== null &&
    postedMinutes >= config.llMinPostedMinutes &&
    measuredMinutes <= Math.min(config.llMaxWaitMinutes, postedMinutes * config.llMaxFractionOfPosted)
  ) {
    return 'LIGHTNING_LANE';
  }
  return 'STANDBY';
}

interface Reduction {
  state: SensingState;
  effects: SensingEffect[];
}

const unchanged = (state: SensingState): Reduction => ({ state, effects: [] });

/** Reset to IDLE and drop the expensive sensors. */
const toIdle = (effects: SensingEffect[] = []): Reduction => ({
  state: INITIAL_SENSING_STATE,
  effects: [...effects, { type: 'SET_TIER', tier: 1 }],
});

/**
 * Advance the state machine by one event. Unknown/irrelevant events for the
 * current phase are no-ops — sensor glue may deliver stragglers out of phase
 * (e.g. a late periodicity score after boarding) and they must be harmless.
 */
export function reduceSensing(
  state: SensingState,
  event: SensingEvent,
  config: SensingConfig = DEFAULT_SENSING_CONFIG,
  ctx: SensingContext = {},
): Reduction {
  switch (state.phase) {
    case 'IDLE':
      if (event.type === 'GEOFENCE_ENTER') {
        return {
          state: {
            ...INITIAL_SENSING_STATE,
            phase: 'NEAR_QUEUE',
            rideId: event.rideId,
            parkId: event.parkId,
            enteredGeofenceAt: event.at,
          },
          effects: [{ type: 'SET_TIER', tier: 2 }],
        };
      }
      return unchanged(state);

    case 'NEAR_QUEUE':
      switch (event.type) {
        case 'PERIODICITY_CONFIRMED':
          // The queue signature confirmed inside the polygon — the journey starts here.
          return {
            state: {
              ...state,
              phase: 'IN_QUEUE',
              queueEnteredAt: event.at,
              periodicityStrength: clamp01(event.strength),
            },
            effects: [{ type: 'SET_TIER', tier: 3 }],
          };
        case 'GEOFENCE_EXIT':
          // Left without ever looking like a queue — not an abandoned journey,
          // just a walk past the entrance. Silent de-escalation.
          if (event.rideId === state.rideId) return toIdle();
          return unchanged(state);
        case 'GEOFENCE_ENTER':
          // Not committed yet — re-anchor to the newest polygon (adjacent
          // entrances can overlap within GPS error).
          return {
            state: {
              ...INITIAL_SENSING_STATE,
              phase: 'NEAR_QUEUE',
              rideId: event.rideId,
              parkId: event.parkId,
              enteredGeofenceAt: event.at,
            },
            effects: [],
          };
        case 'TICK':
          // Bounded escalation window (§5.5): loitering near an entrance
          // without the queue signature is browsing, not queueing.
          if (state.enteredGeofenceAt !== null && event.at - state.enteredGeofenceAt > config.nearQueueTimeoutMs) {
            return toIdle();
          }
          return unchanged(state);
        default:
          return unchanged(state);
      }

    case 'IN_QUEUE':
      switch (event.type) {
        case 'VIBRATION_DETECTED':
          return {
            state: {
              ...state,
              phase: 'BOARDING',
              boardingCandidateAt: event.at,
              vibrationStrength: clamp01(event.strength),
            },
            effects: [],
          };
        case 'GEOFENCE_EXIT':
          // Left the queue before boarding: bailed, or walked a Lightning Lane
          // that never produced a board within the polygon.
          if (event.rideId === state.rideId) {
            return toIdle([{ type: 'JOURNEY_ABANDONED', rideId: state.rideId, reason: 'left_geofence' }]);
          }
          return unchanged(state);
        case 'PERIODICITY_CONFIRMED':
          // Stronger evidence of the same queue — keep the best score.
          return {
            state: { ...state, periodicityStrength: Math.max(state.periodicityStrength, clamp01(event.strength)) },
            effects: [],
          };
        case 'TICK':
          if (state.queueEnteredAt !== null && event.at - state.queueEnteredAt > config.maxQueueDwellMs) {
            return toIdle([
              { type: 'JOURNEY_ABANDONED', rideId: state.rideId as string, reason: 'max_dwell_exceeded' },
            ]);
          }
          return unchanged(state);
        default:
          // GEOFENCE_ENTER for another ride while committed is GPS jitter near
          // polygon boundaries — ignore.
          return unchanged(state);
      }

    case 'BOARDING':
      switch (event.type) {
        case 'VIBRATION_SUSTAINED': {
          const rideId = state.rideId as string;
          const queueEnteredAt = state.queueEnteredAt as number;
          const boardedAt = state.boardingCandidateAt as number;
          const waitMs = boardedAt - queueEnteredAt;

          if (waitMs < config.minJourneyMs) {
            return toIdle([{ type: 'JOURNEY_ABANDONED', rideId, reason: 'implausibly_short' }]);
          }
          if (waitMs > config.maxQueueDwellMs) {
            return toIdle([{ type: 'JOURNEY_ABANDONED', rideId, reason: 'max_dwell_exceeded' }]);
          }

          const measuredMinutes = waitMs / 60_000;
          const vibrationStrength = Math.max(state.vibrationStrength, clamp01(event.strength));
          const posted = ctx.postedWaitMinutes ? ctx.postedWaitMinutes(rideId) : null;
          const journey: SensedJourney = {
            rideId,
            parkId: state.parkId as string,
            queueEnteredAt: new Date(queueEnteredAt).toISOString(),
            boardedAt: new Date(boardedAt).toISOString(),
            measuredMinutes,
            confidence: fuseConfidence(state.periodicityStrength, vibrationStrength),
            entryMethod: classifyEntryMethod(measuredMinutes, posted, config),
          };
          // COMPLETED is transient: emit and return to IDLE (§5.3).
          return toIdle([{ type: 'EMIT_JOURNEY', journey }]);
        }
        case 'VIBRATION_REJECTED':
          // Burst analysis says not a ride vehicle — back to waiting.
          return {
            state: { ...state, phase: 'IN_QUEUE', boardingCandidateAt: null, vibrationStrength: 0 },
            effects: [],
          };
        case 'TICK':
          // The candidate never sustained — revert rather than time out the journey.
          if (
            state.boardingCandidateAt !== null &&
            event.at - state.boardingCandidateAt > config.boardingConfirmTimeoutMs
          ) {
            return {
              state: { ...state, phase: 'IN_QUEUE', boardingCandidateAt: null, vibrationStrength: 0 },
              effects: [],
            };
          }
          return unchanged(state);
        default:
          // GEOFENCE_EXIT while boarding is expected — the vehicle leaves the
          // queue polygon. The journey terminator is vibration, not location (§5.1).
          return unchanged(state);
      }
  }
}

/**
 * Thin stateful wrapper for app code: holds the current state, dispatches
 * events through the reducer, and fans effects out to a listener. The reducer
 * remains the unit under test; this is convenience only.
 */
export class QueueSensingMachine {
  private state: SensingState = INITIAL_SENSING_STATE;

  constructor(
    private readonly onEffect: (effect: SensingEffect) => void,
    private readonly config: SensingConfig = DEFAULT_SENSING_CONFIG,
    private readonly ctx: SensingContext = {},
  ) {}

  get current(): SensingState {
    return this.state;
  }

  dispatch(event: SensingEvent): void {
    const { state, effects } = reduceSensing(this.state, event, this.config, this.ctx);
    this.state = state;
    for (const effect of effects) this.onEffect(effect);
  }
}
