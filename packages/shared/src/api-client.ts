import type { WaitTimesResponse, QueueObservationPayload } from './types';

export interface WaitTimesClientOptions {
  // Base URL of the Go wait-times-api service (no trailing slash required).
  baseUrl: string;
  // Optional fetch override (e.g. for testing). Defaults to global fetch.
  fetchImpl?: typeof fetch;
}

export interface GetWaitTimesParams {
  rideId?: string;
  windowHours?: number;
}

export class WaitTimesApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'WaitTimesApiError';
  }
}

// Minimal typed client for the wait-times-api service.
// Shared by the web app and the mobile app so the request/response
// contract lives in exactly one place.
export class WaitTimesClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: WaitTimesClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    // Bind the default fetch to the global object. Native fetch must be called
    // with the Window (or global) as its receiver; invoking it as
    // `this.fetchImpl(...)` otherwise throws "Illegal invocation" in browsers
    // (react-native-web). A caller-supplied fetchImpl is used as-is.
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  // GET /wait-times — live waits, attraction atlas, and grouped history.
  async getWaitTimes(params: GetWaitTimesParams = {}): Promise<WaitTimesResponse> {
    const query = new URLSearchParams();
    if (params.rideId) query.set('ride_id', params.rideId);
    if (params.windowHours) query.set('window_hours', String(params.windowHours));

    const qs = query.toString();
    const url = `${this.baseUrl}/wait-times${qs ? `?${qs}` : ''}`;

    const res = await this.fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });

    if (!res.ok) {
      throw new WaitTimesApiError(`Failed to fetch wait times (${res.status})`, res.status);
    }

    return (await res.json()) as WaitTimesResponse;
  }

  // POST /observations — submit a finished queue journey.
  // Endpoint is not live yet (design doc Phase 1); the client is ready for it.
  async submitObservation(observation: QueueObservationPayload): Promise<void> {
    const res = await this.fetchImpl(`${this.baseUrl}/observations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(observation),
    });

    if (!res.ok) {
      throw new WaitTimesApiError(`Failed to submit observation (${res.status})`, res.status);
    }
  }
}
