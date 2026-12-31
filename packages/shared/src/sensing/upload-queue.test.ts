import { describe, expect, it } from 'vitest';
import type { QueueObservationPayload } from '../types';
import { WaitTimesApiError } from '../api-client';
import {
  DEFAULT_UPLOAD_QUEUE_OPTIONS,
  JourneyUploadQueue,
  journeyToPayload,
  type KeyValueStorage,
} from './upload-queue';
import type { SensedJourney } from './types';

const T0 = Date.UTC(2026, 6, 1, 18, 0, 0);
const min = (n: number) => n * 60_000;

class MemoryStorage implements KeyValueStorage {
  data = new Map<string, string>();
  async getItem(key: string) {
    return this.data.get(key) ?? null;
  }
  async setItem(key: string, value: string) {
    this.data.set(key, value);
  }
  async removeItem(key: string) {
    this.data.delete(key);
  }
}

function makePayload(overrides: Partial<QueueObservationPayload> = {}): QueueObservationPayload {
  return {
    rideId: 'ride-a',
    parkId: 'park-dl',
    queueEnteredAt: new Date(T0).toISOString(),
    boardedAt: new Date(T0 + min(37)).toISOString(),
    confidence: 0.85,
    entryMethod: 'STANDBY',
    deviceHash: 'hash-1',
    appVersion: '0.1.0',
    ...overrides,
  };
}

/** A submit stub whose behavior is scripted per call. */
function scriptedSubmit(script: Array<'ok' | number | 'network'>) {
  const calls: QueueObservationPayload[] = [];
  const submit = async (payload: QueueObservationPayload) => {
    calls.push(payload);
    const step = script.length ? script.shift() : 'ok';
    if (step === 'ok') return;
    if (step === 'network') throw new Error('fetch failed');
    throw new WaitTimesApiError(`Failed (${step})`, step as number);
  };
  return { submit, calls };
}

describe('journeyToPayload', () => {
  it('maps a journey and never includes a client-computed wait', () => {
    const journey: SensedJourney = {
      rideId: 'ride-a',
      parkId: 'park-dl',
      queueEnteredAt: new Date(T0).toISOString(),
      boardedAt: new Date(T0 + min(37)).toISOString(),
      measuredMinutes: 37,
      confidence: 0.85,
      entryMethod: 'STANDBY',
    };
    const payload = journeyToPayload(journey, 'hash-1', '0.1.0');
    expect(payload).toEqual(makePayload());
    expect('measuredMinutes' in payload).toBe(false);
    expect(payload.attestation).toBeUndefined();

    const withToken = journeyToPayload(journey, 'hash-1', '0.1.0', 'token');
    expect(withToken.attestation).toBe('token');
  });
});

describe('enqueue + persistence', () => {
  it('persists on enqueue and restores via init', async () => {
    const storage = new MemoryStorage();
    const q1 = new JourneyUploadQueue(storage, async () => {});
    await q1.enqueue(makePayload(), T0);
    expect(q1.size).toBe(1);

    // A fresh instance over the same storage sees the item.
    const q2 = new JourneyUploadQueue(storage, async () => {});
    await q2.init();
    expect(q2.size).toBe(1);
  });

  it('dedupes by (rideId, queueEnteredAt)', async () => {
    const q = new JourneyUploadQueue(new MemoryStorage(), async () => {});
    await q.enqueue(makePayload(), T0);
    await q.enqueue(makePayload({ confidence: 0.9 }), T0 + 1000); // same journey replayed
    expect(q.size).toBe(1);
    await q.enqueue(makePayload({ rideId: 'ride-b' }), T0);
    expect(q.size).toBe(2);
  });

  it('resets to empty on corrupt persisted state', async () => {
    const storage = new MemoryStorage();
    storage.data.set(DEFAULT_UPLOAD_QUEUE_OPTIONS.storageKey, '{not json![');
    const q = new JourneyUploadQueue(storage, async () => {});
    await q.init();
    expect(q.size).toBe(0);
  });
});

describe('flush', () => {
  it('sends due items and removes them from the queue + storage', async () => {
    const storage = new MemoryStorage();
    const { submit, calls } = scriptedSubmit(['ok', 'ok']);
    const q = new JourneyUploadQueue(storage, submit);
    await q.enqueue(makePayload(), T0);
    await q.enqueue(makePayload({ rideId: 'ride-b' }), T0);

    const result = await q.flush(T0 + 1000);
    expect(result).toEqual({ sent: 2, failed: 0, dropped: 0 });
    expect(q.size).toBe(0);
    expect(calls).toHaveLength(2);
    expect(JSON.parse(storage.data.get(DEFAULT_UPLOAD_QUEUE_OPTIONS.storageKey) as string)).toEqual([]);
  });

  it('keeps a transiently-failed item with exponential backoff', async () => {
    const { submit, calls } = scriptedSubmit(['network', 'network', 'ok']);
    const q = new JourneyUploadQueue(new MemoryStorage(), submit);
    await q.enqueue(makePayload(), T0);

    // Attempt 1 fails → backoff 30s.
    expect(await q.flush(T0)).toEqual({ sent: 0, failed: 1, dropped: 0 });
    // Not due yet → untouched.
    expect(await q.flush(T0 + 10_000)).toEqual({ sent: 0, failed: 0, dropped: 0 });
    expect(calls).toHaveLength(1);
    // Attempt 2 fails → backoff 60s.
    expect(await q.flush(T0 + 31_000)).toEqual({ sent: 0, failed: 1, dropped: 0 });
    expect(await q.flush(T0 + 31_000 + 59_000)).toEqual({ sent: 0, failed: 0, dropped: 0 });
    // Attempt 3 succeeds.
    expect(await q.flush(T0 + 31_000 + 61_000)).toEqual({ sent: 1, failed: 0, dropped: 0 });
    expect(q.size).toBe(0);
    expect(calls).toHaveLength(3);
  });

  it('drops an item after maxAttempts transient failures', async () => {
    const { submit } = scriptedSubmit(Array(8).fill('network'));
    const q = new JourneyUploadQueue(new MemoryStorage(), submit, {
      ...DEFAULT_UPLOAD_QUEUE_OPTIONS,
      maxAttempts: 3,
      baseBackoffMs: 1000,
      maxBackoffMs: 1000,
    });
    await q.enqueue(makePayload(), T0);

    expect(await q.flush(T0)).toEqual({ sent: 0, failed: 1, dropped: 0 });
    expect(await q.flush(T0 + 2000)).toEqual({ sent: 0, failed: 1, dropped: 0 });
    expect(await q.flush(T0 + 4000)).toEqual({ sent: 0, failed: 0, dropped: 1 });
    expect(q.size).toBe(0);
  });

  it('drops a permanently rejected (4xx) item immediately without retrying', async () => {
    const { submit, calls } = scriptedSubmit([400]);
    const q = new JourneyUploadQueue(new MemoryStorage(), submit);
    await q.enqueue(makePayload(), T0);

    expect(await q.flush(T0)).toEqual({ sent: 0, failed: 0, dropped: 1 });
    expect(q.size).toBe(0);
    expect(calls).toHaveLength(1);
  });

  it('retries 429 and 5xx as transient', async () => {
    const { submit } = scriptedSubmit([429, 503, 'ok']);
    const q = new JourneyUploadQueue(new MemoryStorage(), submit, {
      ...DEFAULT_UPLOAD_QUEUE_OPTIONS,
      baseBackoffMs: 1000,
      maxBackoffMs: 1000,
    });
    await q.enqueue(makePayload(), T0);
    expect(await q.flush(T0)).toEqual({ sent: 0, failed: 1, dropped: 0 });
    expect(await q.flush(T0 + 2000)).toEqual({ sent: 0, failed: 1, dropped: 0 });
    expect(await q.flush(T0 + 4000)).toEqual({ sent: 1, failed: 0, dropped: 0 });
  });

  it('purges stale items without spending network on them', async () => {
    const { submit, calls } = scriptedSubmit(['ok']);
    const q = new JourneyUploadQueue(new MemoryStorage(), submit);
    await q.enqueue(makePayload(), T0);
    const twoDaysLater = T0 + DEFAULT_UPLOAD_QUEUE_OPTIONS.maxAgeMs + 1;

    expect(await q.flush(twoDaysLater)).toEqual({ sent: 0, failed: 0, dropped: 1 });
    expect(calls).toHaveLength(0);
  });

  it('is a no-op while another flush is in flight', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const q = new JourneyUploadQueue(new MemoryStorage(), async () => {
      await gate;
    });
    await q.enqueue(makePayload(), T0);

    const first = q.flush(T0);
    const second = await q.flush(T0); // re-entrant while first awaits the gate
    expect(second).toEqual({ sent: 0, failed: 0, dropped: 0 });
    release();
    expect(await first).toEqual({ sent: 1, failed: 0, dropped: 0 });
  });
});
