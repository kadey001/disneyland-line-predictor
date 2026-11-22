/**
 * Environment configuration with Zod validation.
 *
 * The web app's only hard dependency is the wait-times API, and that has a
 * working default, so a fresh checkout runs with no .env at all. DATABASE_URL
 * and the NEXTAUTH_* values are informational (reported by /api/health) — the
 * Next app never talks to the database directly, so their absence must not stop
 * it from booting.
 */

import { z } from 'zod';

export class ConfigError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'ConfigError';
    }
}

/** Deployed wait-times API, used when WAIT_TIMES_API_URL is not set. */
export const DEFAULT_WAIT_TIMES_API_URL = 'https://wait-times-api-602235714983.us-west2.run.app';

const environmentSchema = z.object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    WAIT_TIMES_API_URL: z.string().url('WAIT_TIMES_API_URL must be a valid URL'),
    DATABASE_URL: z.string().optional(),
    NEXTAUTH_SECRET: z.string().optional(),
    NEXTAUTH_URL: z.string().optional(),
});

// Strip surrounding quotes/whitespace that some hosts leave on env values.
const cleanEnvVar = (val: string | undefined): string => {
    if (!val) return '';
    let cleaned = val.trim();
    if ((cleaned.startsWith('"') && cleaned.endsWith('"')) ||
        (cleaned.startsWith("'") && cleaned.endsWith("'"))) {
        cleaned = cleaned.slice(1, -1).trim();
    }
    return cleaned;
};

const envData = {
    NODE_ENV: process.env.NODE_ENV,
    // Trailing slashes would produce "//wait-times" when the path is appended.
    WAIT_TIMES_API_URL: (cleanEnvVar(process.env.WAIT_TIMES_API_URL) || DEFAULT_WAIT_TIMES_API_URL).replace(/\/+$/, ''),
    DATABASE_URL: cleanEnvVar(process.env.DATABASE_URL),
    NEXTAUTH_SECRET: cleanEnvVar(process.env.NEXTAUTH_SECRET),
    NEXTAUTH_URL: cleanEnvVar(process.env.NEXTAUTH_URL),
};

let validatedEnv: z.infer<typeof environmentSchema>;

try {
    validatedEnv = environmentSchema.parse(envData);
} catch (error) {
    if (!(error instanceof z.ZodError)) throw error;

    const summary = error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join(', ');
    if (envData.NODE_ENV === 'production') {
        throw new ConfigError(`Environment validation failed: ${summary}`);
    }
    console.warn(`Environment validation failed (${summary}); falling back to the default wait-times API.`);
    validatedEnv = {
        ...envData,
        NODE_ENV: (envData.NODE_ENV as 'development' | 'production' | 'test') || 'development',
        WAIT_TIMES_API_URL: DEFAULT_WAIT_TIMES_API_URL,
    };
}

export const config = {
    ...validatedEnv,

    get isProduction() { return this.NODE_ENV === 'production'; },
    get isDevelopment() { return this.NODE_ENV === 'development'; },
    get isTest() { return this.NODE_ENV === 'test'; },
} as const;

export type EnvironmentConfig = typeof config;
