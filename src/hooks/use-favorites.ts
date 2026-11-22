import { useCallback, useMemo } from "react";
import { useLocalValue } from "@/lib/local-store";

export type FavoritesMap = Record<string, true>;

const EMPTY: FavoritesMap = {};

/**
 * The set of saved ride ids, persisted in localStorage and shared live between
 * every component (and browser tab) that reads it.
 */
export function useFavorites() {
    const [favs, setFavs] = useLocalValue<FavoritesMap>("lineMagic.favs", EMPTY);

    const isFav = useCallback((rideId: string) => !!favs[rideId], [favs]);

    const toggleFav = useCallback((rideId: string) => {
        setFavs((prev) => {
            const next = { ...prev };
            if (next[rideId]) delete next[rideId];
            else next[rideId] = true;
            return next;
        });
    }, [setFavs]);

    const count = useMemo(() => Object.keys(favs).length, [favs]);

    return { favs, isFav, toggleFav, count };
}
