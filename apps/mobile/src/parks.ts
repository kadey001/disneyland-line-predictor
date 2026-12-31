// Park metadata for the Line Magic mobile UI — mirrors src/lib/parks.ts on the
// web. Real data has two parks; each gets an accent hue used on the card stripe
// and park pill.
export interface ParkMeta {
  name: string; // exact parkName from the attractionAtlas
  label: string; // short display label
  hue: string; // accent color
}

export const PARKS: ParkMeta[] = [
  { name: 'Disneyland Park', label: 'Disneyland', hue: '#c79cff' },
  { name: 'Disney California Adventure Park', label: 'California Adventure', hue: '#6cc6ee' },
];

const PARK_BY_NAME = new Map(PARKS.map((p) => [p.name, p]));

// Fixed fallback accent for unrecognized parks (gold works on both themes).
export const DEFAULT_PARK_HUE = '#e0a52e';

export function getParkHue(parkName: string | undefined | null): string {
  return (parkName ? PARK_BY_NAME.get(parkName)?.hue : undefined) ?? DEFAULT_PARK_HUE;
}

export function getParkLabel(parkName: string | undefined | null): string {
  return (parkName ? PARK_BY_NAME.get(parkName)?.label : undefined) ?? parkName ?? 'Park';
}
