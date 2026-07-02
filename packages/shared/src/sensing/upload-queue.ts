import type { QueueObservationPayload } from '../types';
import type { SensedJourney } from './types';

// Durable journey upload queue. Parks have spotty signal, so finished journeys
// are persisted locally and retried until they reach POST /observations
// (adoption plan §4: "a durable queue posts finished journeys, retrying on
// reconnect"). The queue is deliberately passive — no timers, no network
// listeners. The mobile glue calls flush() on connectivity change / app
// foreground, which keeps this layer pure and unit-testable: storage and the
// submit function are both injected.

/** Minimal async key-value store — AsyncStorage on mobile, in-memory in tests. */
export interface KeyValueStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

interface QueuedItem {
  id: string;
  payload: QueueObservationPayload;
  enqueuedAt: number;
  attempts: number;
  /** Epoch ms before which this item is skipped by flush (backoff). */
  nextAttemptAt: number;
}

export interface UploadQueueOptions {
  storageKey: string;
  /** Drop an item after this many failed attempts. */
  maxAttempts: number;
  /** Drop an item older than this — a two-day-old wait is worthless to rollups. */
  maxAgeMs: number;
  /** First retry delay; doubles per attempt. */
  baseBackoffMs: number;
  /** Backoff ceiling. */
  maxBackoffMs: number;
}

export const DEFAULT_UPLOAD_QUEUE_OPTIONS: UploadQueueOptions = {
  storageKey: 'linemagic.journey-queue.v1',
  maxAttempts: 8,
  maxAgeMs: 48 * 60 * 60_000,
  baseBackoffMs: 30_000,
  maxBackoffMs: 30 * 60_000,
};

export interface FlushResult {
  sent: number;
  failed: number;
  dropped: number;
}

/**
 * Build the upload payload from a finished journey. The device hash is a
 * rotating salted hash — never a stable identity — and the measured wait is
 * deliberately NOT included: the server recomputes it from the timestamps.
 */
export function journeyToPayload(
  journey: SensedJourney,
  deviceHash: string,
  appVersion: string,
  attestation?: string,
): QueueObservationPayload {
  return {
    rideId: journey.rideId,
    parkId: journey.parkId,
    queueEnteredAt: journey.queueEnteredAt,
    boardedAt: journey.boardedAt,
    confidence: journey.confidence,
    entryMethod: journey.entryMethod,
    deviceHash,
    appVersion,
    ...(attestation ? { attestation } : {}),
  };
}

/**
 * A 4xx (except 408/429) means the server rejected the payload as invalid —
 * retrying the same bytes can never succeed, so the item is dropped instead of
 * burning its attempts. Anything else (network failure, 5xx, timeout) retries.
 */
function isPermanentRejection(err: unknown): boolean {
  const status = (err as { status?: unknown })?.status;
  return typeof status === 'number' && status >= 400 && status < 500 && status !== 408 && status !== 429;
}

export class JourneyUploadQueue {
  private items: QueuedItem[] = [];
  private loaded = false;
  private flushing = false;

  constructor(
    private readonly storage: KeyValueStorage,
    private readonly submit: (payload: QueueObservationPayload) => Promise<void>,
    private readonly options: UploadQueueOptions = DEFAULT_UPLOAD_QUEUE_OPTIONS,
  ) {}

  /** Number of journeys currently waiting to upload. */
  get size(): number {
    return this.items.length;
  }

  /** Load the persisted queue. Corrupt/unreadable state resets to empty. */
  async init(): Promise<void> {
    try {
      const raw = await this.storage.getItem(this.options.storageKey);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        this.items = Array.isArray(parsed) ? (parsed as QueuedItem[]) : [];
      }
    } catch {
      this.items = [];
    }
    this.loaded = true;
  }

  /**
   * Add a finished journey. Idempotent per (rideId, queueEnteredAt) — the
   * state machine can only produce one journey per queue entry, so a duplicate
   * enqueue is a replay and is ignored.
   */
  async enqueue(payload: QueueObservationPayload, now: number = Date.now()): Promise<void> {
    await this.ensureLoaded();
    const id = `${payload.rideId}:${payload.queueEnteredAt}`;
    if (this.items.some((i) => i.id === id)) return;
    this.items.push({ id, payload, enqueuedAt: now, attempts: 0, nextAttemptAt: now });
    await this.persist();
  }

  /**
   * Attempt every due item once. Items keep their queue slot on transient
   * failure with exponential backoff; permanent (4xx) rejections, exhausted
   * retries, and stale items are dropped. Re-entrant calls are no-ops while a
   * flush is in flight.
   */
  async flush(now: number = Date.now()): Promise<FlushResult> {
    await this.ensureLoaded();
    if (this.flushing) return { sent: 0, failed: 0, dropped: 0 };
    this.flushing = true;

    const result: FlushResult = { sent: 0, failed: 0, dropped: 0 };
    try {
      // Purge stale items before spending network on them.
      const fresh: QueuedItem[] = [];
      for (const item of this.items) {
        if (now - item.enqueuedAt > this.options.maxAgeMs) result.dropped++;
        else fresh.push(item);
      }
      this.items = fresh;

      const remaining: QueuedItem[] = [];
      for (const item of this.items) {
        if (item.nextAttemptAt > now) {
          remaining.push(item); // backing off — not due yet
          continue;
        }
        try {
          await this.submit(item.payload);
          result.sent++;
        } catch (err) {
          if (isPermanentRejection(err)) {
            result.dropped++;
            continue;
          }
          item.attempts++;
          if (item.attempts >= this.options.maxAttempts) {
            result.dropped++;
            continue;
          }
          const backoff = Math.min(
            this.options.maxBackoffMs,
            this.options.baseBackoffMs * 2 ** (item.attempts - 1),
          );
          item.nextAttemptAt = now + backoff;
          result.failed++;
          remaining.push(item);
        }
      }
      this.items = remaining;
      await this.persist();
      return result;
    } finally {
      this.flushing = false;
    }
  }

  private async ensureLoaded(): Promise<void> {
    if (!this.loaded) await this.init();
  }

  private async persist(): Promise<void> {
    await this.storage.setItem(this.options.storageKey, JSON.stringify(this.items));
  }
}
