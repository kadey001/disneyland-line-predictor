import { NextResponse } from 'next/server';
import { rateLimitDelay } from './rate-limit';
import { isUpstreamError } from './wait-times-server';

/** Every /api failure has the same shape, `{ error }`, and is never cached. */
export function errorResponse(message: string, status: number, headers: Record<string, string> = {}): NextResponse {
    return NextResponse.json({ error: message }, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

/** A 429 when the caller is over the limit, otherwise null. */
export function rateLimited(request: Request): NextResponse | null {
    const retryAfter = rateLimitDelay(request.headers);
    return retryAfter > 0 ? errorResponse('Too many requests', 429, { 'Retry-After': String(retryAfter) }) : null;
}

/** Maps a thrown error to a response; only upstream errors' messages are safe to show. */
export function failureResponse(error: unknown, fallbackMessage: string): NextResponse {
    console.error(`${fallbackMessage}:`, error instanceof Error ? error.message : error);
    return isUpstreamError(error)
        ? errorResponse(error.message, error.status)
        : errorResponse(fallbackMessage, 500);
}
