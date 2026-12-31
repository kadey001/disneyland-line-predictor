import { describe, expect, it } from 'vitest';
import {
  classifyEntryMethod,
  fuseConfidence,
  QueueSensingMachine,
  reduceSensing,
} from './state-machine';
import {
  DEFAULT_SENSING_CONFIG,
  INITIAL_SENSING_STATE,
  type SensedJourney,
  type SensingEffect,
  type SensingEvent,
  type SensingState,
} from './types';

// Fixture-trace tests: each scenario replays a recorded-style event sequence
// through the pure reducer and asserts on the resulting states + effects.

const T0 = Date.UTC(2026, 6, 1, 18, 0, 0); // 2026-07-01T18:00:00Z
const min = (n: number) => n * 60_000;
const at = (minutes: number) => T0 + min(minutes);

const RIDE = 'ride-big-thunder';
const PARK = 'park-dl';

const enter = (m: number, rideId = RIDE, parkId = PARK): SensingEvent => ({
  type: 'GEOFENCE_ENTER',
  rideId,
  parkId,
  at: at(m),
});
const exit = (m: number, rideId = RIDE): SensingEvent => ({ type: 'GEOFENCE_EXIT', rideId, at: at(m) });
const periodicity = (m: number, strength = 0.8): SensingEvent => ({
  type: 'PERIODICITY_CONFIRMED',
  at: at(m),
  strength,
});
const vibration = (m: number, strength = 0.9): SensingEvent => ({
  type: 'VIBRATION_DETECTED',
  at: at(m),
  strength,
});
const sustained = (m: number, strength = 0.95): SensingEvent => ({
  type: 'VIBRATION_SUSTAINED',
  at: at(m),
  strength,
});
const rejected = (m: number): SensingEvent => ({ type: 'VIBRATION_REJECTED', at: at(m) });
const tick = (m: number): SensingEvent => ({ type: 'TICK', at: at(m) });

/** Replay a trace, returning the final state and every effect in order. */
function replay(
  events: SensingEvent[],
  postedWaitMinutes?: (rideId: string) => number | null,
): { state: SensingState; effects: SensingEffect[] } {
  let state = INITIAL_SENSING_STATE;
  const effects: SensingEffect[] = [];
  for (const event of events) {
    const r = reduceSensing(state, event, DEFAULT_SENSING_CONFIG, { postedWaitMinutes });
    state = r.state;
    effects.push(...r.effects);
  }
  return { state, effects };
}

const emitted = (effects: SensingEffect[]): SensedJourney[] =>
  effects.filter((e) => e.type === 'EMIT_JOURNEY').map((e) => (e as { journey: SensedJourney }).journey);

describe('happy path', () => {
  it('walks IDLE → NEAR_QUEUE → IN_QUEUE → BOARDING → emit → IDLE with correct timestamps', () => {
    const { state, effects } = replay([
      enter(0),
      periodicity(3, 0.8), // queue entered at T0+3m
      tick(20),
      vibration(40, 0.9), // boarding candidate at T0+40m
      sustained(40.5, 0.95),
    ]);

    expect(state.phase).toBe('IDLE');
    const journeys = emitted(effects);
    expect(journeys).toHaveLength(1);
    const j = journeys[0];
    expect(j.rideId).toBe(RIDE);
    expect(j.parkId).toBe(PARK);
    expect(j.queueEnteredAt).toBe(new Date(at(3)).toISOString());
    expect(j.boardedAt).toBe(new Date(at(40)).toISOString());
    expect(j.measuredMinutes).toBeCloseTo(37, 5);
    expect(j.entryMethod).toBe('STANDBY');
    expect(j.confidence).toBeCloseTo(fuseConfidence(0.8, 0.95), 10);
  });

  it('escalates sensing tiers 2 → 3 and drops to 1 after the emit', () => {
    const { effects } = replay([enter(0), periodicity(3), vibration(40), sustained(41)]);
    const tiers = effects.filter((e) => e.type === 'SET_TIER').map((e) => (e as { tier: number }).tier);
    expect(tiers).toEqual([2, 3, 1]);
  });
});

describe('NEAR_QUEUE', () => {
  it('returns to IDLE silently on geofence exit without the queue signature', () => {
    const { state, effects } = replay([enter(0), exit(5)]);
    expect(state).toEqual(INITIAL_SENSING_STATE);
    expect(effects.some((e) => e.type === 'JOURNEY_ABANDONED')).toBe(false);
    expect(emitted(effects)).toHaveLength(0);
  });

  it('times out back to IDLE when no periodicity appears within the window', () => {
    const { state } = replay([enter(0), tick(31)]); // nearQueueTimeoutMs = 30 min
    expect(state.phase).toBe('IDLE');
  });

  it('stays in NEAR_QUEUE on a tick within the window', () => {
    const { state } = replay([enter(0), tick(29)]);
    expect(state.phase).toBe('NEAR_QUEUE');
  });

  it('re-anchors to the newest geofence before committing', () => {
    const { state } = replay([enter(0), enter(2, 'ride-other', 'park-dca')]);
    expect(state.phase).toBe('NEAR_QUEUE');
    expect(state.rideId).toBe('ride-other');
    expect(state.parkId).toBe('park-dca');
    expect(state.enteredGeofenceAt).toBe(at(2));
  });

  it('ignores an exit event for a different ride', () => {
    const { state } = replay([enter(0), exit(1, 'ride-other')]);
    expect(state.phase).toBe('NEAR_QUEUE');
  });
});

describe('IN_QUEUE', () => {
  it('abandons with left_geofence when exiting before boarding', () => {
    const { state, effects } = replay([enter(0), periodicity(3), exit(10)]);
    expect(state.phase).toBe('IDLE');
    expect(effects).toContainEqual({ type: 'JOURNEY_ABANDONED', rideId: RIDE, reason: 'left_geofence' });
    expect(emitted(effects)).toHaveLength(0);
  });

  it('abandons with max_dwell_exceeded after the 4h plausibility cap', () => {
    const { state, effects } = replay([enter(0), periodicity(3), tick(3 + 241)]);
    expect(state.phase).toBe('IDLE');
    expect(effects).toContainEqual({
      type: 'JOURNEY_ABANDONED',
      rideId: RIDE,
      reason: 'max_dwell_exceeded',
    });
  });

  it('keeps the strongest periodicity score seen', () => {
    const { state } = replay([enter(0), periodicity(3, 0.5), periodicity(10, 0.9), periodicity(15, 0.4)]);
    expect(state.periodicityStrength).toBe(0.9);
  });

  it('ignores a geofence enter for another ride while committed', () => {
    const { state } = replay([enter(0), periodicity(3), enter(5, 'ride-other', 'park-dca')]);
    expect(state.phase).toBe('IN_QUEUE');
    expect(state.rideId).toBe(RIDE);
  });
});

describe('BOARDING', () => {
  it('reverts to IN_QUEUE when the vibration is rejected, then emits from a later real boarding', () => {
    const { state, effects } = replay([
      enter(0),
      periodicity(3),
      vibration(20, 0.7), // false positive (e.g. stroller on rough pavement)
      rejected(20.5),
      vibration(45, 0.9), // the real one
      sustained(45.5, 0.95),
    ]);
    expect(state.phase).toBe('IDLE');
    const journeys = emitted(effects);
    expect(journeys).toHaveLength(1);
    // boardedAt must come from the second candidate, not the rejected one.
    expect(journeys[0].boardedAt).toBe(new Date(at(45)).toISOString());
    expect(journeys[0].measuredMinutes).toBeCloseTo(42, 5);
  });

  it('reverts to IN_QUEUE when the candidate never sustains (timeout tick)', () => {
    const { state } = replay([enter(0), periodicity(3), vibration(20), tick(22)]); // confirm window 90s
    expect(state.phase).toBe('IN_QUEUE');
    expect(state.boardingCandidateAt).toBeNull();
  });

  it('still emits when the geofence exit arrives during boarding (vehicle left the polygon)', () => {
    const { effects } = replay([enter(0), periodicity(3), vibration(40), exit(40.4), sustained(40.8)]);
    expect(emitted(effects)).toHaveLength(1);
  });

  it('drops an implausibly short journey instead of emitting', () => {
    const { effects } = replay([enter(0), periodicity(3), vibration(3.5), sustained(3.7)]); // 30s wait
    expect(emitted(effects)).toHaveLength(0);
    expect(effects).toContainEqual({ type: 'JOURNEY_ABANDONED', rideId: RIDE, reason: 'implausibly_short' });
  });
});

describe('entry-method tagging', () => {
  it('tags a decisively short journey against a long posted wait as LIGHTNING_LANE', () => {
    const posted = () => 60;
    const { effects } = replay([enter(0), periodicity(3), vibration(11), sustained(11.5)], posted); // 8 min
    expect(emitted(effects)[0].entryMethod).toBe('LIGHTNING_LANE');
  });

  it('keeps STANDBY when no posted wait is available, even for a short journey', () => {
    const { effects } = replay([enter(0), periodicity(3), vibration(11), sustained(11.5)]);
    expect(emitted(effects)[0].entryMethod).toBe('STANDBY');
  });

  it('classifyEntryMethod is conservative', () => {
    expect(classifyEntryMethod(8, 60)).toBe('LIGHTNING_LANE'); // 8 <= min(12, 21)
    expect(classifyEntryMethod(15, 60)).toBe('STANDBY'); // over the absolute cap
    expect(classifyEntryMethod(8, 20)).toBe('STANDBY'); // posted too short to compare
    expect(classifyEntryMethod(10, 25)).toBe('STANDBY'); // 10 > 25 * 0.35 = 8.75
    expect(classifyEntryMethod(8, 25)).toBe('LIGHTNING_LANE'); // 8 <= min(12, 8.75)
    expect(classifyEntryMethod(8, null)).toBe('STANDBY');
  });
});

describe('confidence fusion', () => {
  it('weights vibration above periodicity over a small base', () => {
    expect(fuseConfidence(0, 0)).toBeCloseTo(0.2, 10);
    expect(fuseConfidence(1, 0)).toBeCloseTo(0.55, 10);
    expect(fuseConfidence(0, 1)).toBeCloseTo(0.65, 10);
    expect(fuseConfidence(1, 1)).toBeCloseTo(1, 10);
  });

  it('clamps out-of-range strengths', () => {
    expect(fuseConfidence(5, -3)).toBeCloseTo(0.55, 10);
  });
});

describe('robustness to out-of-phase events', () => {
  it('ignores sensor stragglers in IDLE', () => {
    const { state, effects } = replay([periodicity(0), vibration(1), sustained(2), rejected(3), tick(4)]);
    expect(state).toEqual(INITIAL_SENSING_STATE);
    expect(effects).toHaveLength(0);
  });

  it('ignores vibration events in NEAR_QUEUE (no queue signature yet)', () => {
    const { state } = replay([enter(0), vibration(1), sustained(1.5)]);
    expect(state.phase).toBe('NEAR_QUEUE');
  });
});

describe('QueueSensingMachine wrapper', () => {
  it('holds state across dispatches and fans out effects in order', () => {
    const effects: SensingEffect[] = [];
    const machine = new QueueSensingMachine((e) => effects.push(e));
    machine.dispatch(enter(0));
    machine.dispatch(periodicity(3));
    machine.dispatch(vibration(40));
    machine.dispatch(sustained(41));
    expect(machine.current.phase).toBe('IDLE');
    expect(emitted(effects)).toHaveLength(1);
    const tiers = effects.filter((e) => e.type === 'SET_TIER').map((e) => (e as { tier: number }).tier);
    expect(tiers).toEqual([2, 3, 1]);
  });
});
