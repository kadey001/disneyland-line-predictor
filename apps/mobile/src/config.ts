// The wait-times-api base URL is injected at build time via an EXPO_PUBLIC_ env
// var (Expo exposes any EXPO_PUBLIC_* var to the client). Copy .env.example to
// .env and set it — see the app README.
export const WAIT_TIMES_API_URL = process.env.EXPO_PUBLIC_WAIT_TIMES_API_URL ?? '';
