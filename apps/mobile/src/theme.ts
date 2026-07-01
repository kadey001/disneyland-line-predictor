import { Platform } from 'react-native';

// Line Magic palettes for the mobile app. Concrete color values ported from the
// web app's light (":root") and night (".dark") themes in src/app/globals.css —
// React Native can't use CSS custom properties, so both palettes are
// materialized here. Translucent web tokens over a gradient are flattened to
// solids that read well on each background. Keep in sync with the web themes.

export interface Theme {
  // Sky background gradient (body background on the web)
  sky1: string;
  sky2: string;
  sky3: string;
  // Surfaces
  card: string;
  card2: string;
  card3: string;
  header: string;
  // Ink / text
  ink: string;
  ink2: string;
  ink3: string;
  // Lines / borders
  line: string;
  line2: string;
  // Gold accents
  gold: string;
  gold2: string;
  goldDeep: string;
  glow: string;
  // Wait-status scale
  open: string;
  mod: string;
  busy: string;
  down: string;
  // Subtle chart gridlines
  grid: string;
}

export const lightTheme: Theme = {
  sky1: '#a9daff',
  sky2: '#8bc6f2',
  sky3: '#d7ecfd',
  card: '#ffffff',
  card2: '#f2f6fc',
  card3: '#eaf1fb',
  header: 'rgba(255,255,255,0.62)',
  ink: '#222c47',
  ink2: '#43527a',
  ink3: '#7886a4',
  line: 'rgba(40, 60, 110, 0.15)',
  line2: 'rgba(40, 60, 110, 0.10)',
  gold: '#e0a52e',
  gold2: '#f4c75f',
  goldDeep: '#a9741a',
  glow: 'rgba(224,165,46,0.28)',
  open: '#27a877',
  mod: '#dd9b1e',
  busy: '#ef6d44',
  down: '#9aa6bc',
  grid: 'rgba(40,60,110,0.10)',
};

export const darkTheme: Theme = {
  sky1: '#13112e',
  sky2: '#241a52',
  sky3: '#3f2168',
  card: '#241c4a',
  card2: '#1a1440',
  card3: '#2e2560',
  header: 'rgba(12,10,32,0.55)',
  ink: '#f7f0e1',
  ink2: '#cabde8',
  ink3: '#9286b6',
  line: 'rgba(243, 220, 160, 0.18)',
  line2: 'rgba(255, 255, 255, 0.07)',
  gold: '#ecc764',
  gold2: '#f7e4ab',
  goldDeep: '#c4922f',
  glow: 'rgba(236,199,100,0.30)',
  open: '#63d6a6',
  mod: '#f1c75e',
  busy: '#ff8a66',
  down: '#8094b3',
  grid: 'rgba(255,255,255,0.07)',
};

export type ThemeMode = 'light' | 'dark';

export const THEMES: Record<ThemeMode, Theme> = { light: lightTheme, dark: darkTheme };

// The web brand/headings use Cormorant Garamond (serif). We approximate with a
// system serif stack rather than pulling a webfont, so no async font loading.
export const serifFamily = Platform.select({
  web: 'Georgia, "Cormorant Garamond", "Times New Roman", serif',
  ios: 'Georgia',
  default: 'serif',
}) as string;

// Gold gradient (top → bottom) for primary CTAs / active pills, per theme.
export function goldGradient(theme: Theme): readonly [string, string] {
  return [theme.gold2, theme.gold];
}
