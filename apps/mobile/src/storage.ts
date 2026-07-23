import AsyncStorage from '@react-native-async-storage/async-storage';

// Thin typed wrapper over AsyncStorage for the app's small persisted bits
// (favorites, theme choice). On web (react-native-web) this is backed by
// localStorage, so it works in the Expo web preview too. All calls are
// best-effort: a storage failure must never crash the UI, so reads fall back to
// a default and writes are fire-and-forget.

export const STORAGE_KEYS = {
  favorites: 'linemagic.favorites.v1',
  themeMode: 'linemagic.themeMode.v1',
  timeRange: 'linemagic.timeRange.v1',
} as const;

export async function loadJSON<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (raw == null) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function saveJSON(key: string, value: unknown): Promise<void> {
  try {
    await AsyncStorage.setItem(key, JSON.stringify(value));
  } catch {
    // best-effort; ignore
  }
}
