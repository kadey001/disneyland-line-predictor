/**
 * Server-side environment configuration.
 *
 * The web app's only hard dependency is the wait-times API, and that has a
 * working default, so a fresh checkout runs with no .env at all.
 */

/** Deployed wait-times API, used when WAIT_TIMES_API_URL is not set. */
export const DEFAULT_WAIT_TIMES_API_URL = 'https://wait-times-api-602235714983.us-west2.run.app';

export class ConfigError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'ConfigError';
    }
}

/** Strips the surrounding quotes/whitespace that some hosts leave on env values. */
export function cleanEnvVar(value: string | undefined): string {
    const trimmed = (value ?? '').trim();
    const quoted = trimmed.match(/^(["'])(.*)\1$/);
    return (quoted ? quoted[2] : trimmed).trim();
}

/** Resolves the wait-times API base URL; a set-but-malformed value is an error, not a silent fallback. */
export function resolveWaitTimesApiUrl(raw: string | undefined): string {
    const value = cleanEnvVar(raw) || DEFAULT_WAIT_TIMES_API_URL;
    let protocol: string;
    try {
        protocol = new URL(value).protocol;
    } catch {
        throw new ConfigError('WAIT_TIMES_API_URL must be a valid URL');
    }
    if (protocol !== 'http:' && protocol !== 'https:') {
        throw new ConfigError('WAIT_TIMES_API_URL must be an http(s) URL');
    }
    // Trailing slashes would produce "//wait-times" when the path is appended.
    return value.replace(/\/+$/, '');
}

export const config = {
    WAIT_TIMES_API_URL: resolveWaitTimesApiUrl(process.env.WAIT_TIMES_API_URL),
} as const;
