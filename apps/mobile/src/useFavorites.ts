import { useCallback, useEffect, useRef, useState } from 'react';
import { STORAGE_KEYS, loadJSON, saveJSON } from './storage';

// Favorites, persisted to AsyncStorage. Hydrates once on mount; every change is
// written back. Writes only happen after hydration so the initial empty set
// can't clobber stored favorites before they load.
export function useFavorites() {
  const [favs, setFavs] = useState<Set<string>>(() => new Set());
  const hydrated = useRef(false);

  useEffect(() => {
    let cancelled = false;
    loadJSON<string[]>(STORAGE_KEYS.favorites, []).then((ids) => {
      if (!cancelled) setFavs(new Set(ids));
      hydrated.current = true;
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (hydrated.current) saveJSON(STORAGE_KEYS.favorites, [...favs]);
  }, [favs]);

  const isFav = useCallback((id: string) => favs.has(id), [favs]);
  const toggleFav = useCallback((id: string) => {
    setFavs((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  return { isFav, toggleFav };
}
