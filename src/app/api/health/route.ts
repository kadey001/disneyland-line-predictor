import { NextResponse } from 'next/server';
import { rateLimited } from '@/lib/api-response';
import { loadWaitTimes } from '@/lib/wait-times-server';

export const dynamic = 'force-dynamic';

const PROBE_TIMEOUT_MS = 3_000;

/**
 * Health check. By default it answers "this server is up" and nothing else: it
 * is public, so it doesn't describe the configuration. With
 * HEALTH_CHECK_APIS=true it also reports (503 if not) whether live data can be
 * loaded, through the shared cache so polling it can't load the upstream.
 */
export async function GET(request: Request) {
    const limited = rateLimited(request);
    if (limited) return limited;

    const checks: Record<string, boolean> = {};
    if (process.env.HEALTH_CHECK_APIS === 'true') {
        checks.waitTimesApi = await loadWaitTimes({}, PROBE_TIMEOUT_MS).then((r) => !r.stale, () => false);
    }
    const healthy = Object.values(checks).every(Boolean);

    return NextResponse.json(
        { status: healthy ? 'healthy' : 'unhealthy', timestamp: new Date().toISOString(), checks },
        { status: healthy ? 200 : 503, headers: { 'Cache-Control': 'no-store' } },
    );
}
