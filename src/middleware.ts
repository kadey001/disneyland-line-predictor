import { NextRequest, NextResponse } from 'next/server';

/**
 * CORS for the public /api/* routes: an env-driven allowlist, so the endpoints
 * can't be used as an open cross-origin proxy. The app calls these routes
 * same-origin and never needs CORS; this only governs other sites' browsers.
 *
 * ALLOWED_ORIGINS is a comma-separated list of origins. Unset, no other origin
 * is allowed in production, and http://localhost:3000 is in development.
 */
function allowedOrigins(): string[] {
    const fallback = process.env.NODE_ENV === 'production' ? '' : 'http://localhost:3000';
    return (process.env.ALLOWED_ORIGINS ?? fallback)
        .split(',')
        .map((origin) => origin.trim().replace(/\/$/, ''))
        .filter(Boolean);
}

export function middleware(request: NextRequest) {
    // Answer CORS preflight here; everything else continues to the route.
    const response = request.method === 'OPTIONS'
        ? new NextResponse(null, { status: 204 })
        : NextResponse.next();

    // Caches must key on Origin since the allowed value varies per request.
    response.headers.append('Vary', 'Origin');
    const origin = request.headers.get('origin');
    if (origin && allowedOrigins().includes(origin)) {
        response.headers.set('Access-Control-Allow-Origin', origin);
        response.headers.set('Access-Control-Allow-Methods', 'GET, OPTIONS');
        response.headers.set('Access-Control-Allow-Headers', 'Content-Type');
    }
    return response;
}

export const config = {
    matcher: '/api/:path*',
};
