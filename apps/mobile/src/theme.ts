import { Platform } from 'react-native';

// Line Magic palette for the mobile app. Concrete color values ported from the
// web app's light ("day") theme in src/app/globals.css — React Native can't use
// CSS custom properties, so the tokens are materialized here. Keep in sync with
// the web :root theme.
export const theme = {
  // Sky background gradient (body background on the web)
  sky1: '#a9daff',
  sky2: '#8bc6f2',
  sky3: '#d7ecfd',

  // Surfaces
  card: '#ffffff',
  card2: '#f2f6fc',
  card3: '#eaf1fb',
  header: 'rgba(255,255,255,0.62)',

  // Ink / text
  ink: '#222c47',
  ink2: '#43527a',
  ink3: '#7886a4',

  // Lines / borders
  line: 'rgba(40, 60, 110, 0.15)',
  line2: 'rgba(40, 60, 110, 0.10)',

  // Gold accents
  gold: '#e0a52e',
  gold2: '#f4c75f',
  goldDeep: '#a9741a',
  glow: 'rgba(224,165,46,0.28)',

  // Wait-status scale
  open: '#27a877',
  mod: '#dd9b1e',
  busy: '#ef6d44',
  down: '#9aa6bc',
} as const;

export type Theme = typeof theme;

// The web brand/headings use Cormorant Garamond (serif). We approximate with a
// system serif stack rather than pulling a webfont, so no async font loading.
export const serifFamily = Platform.select({
  web: 'Georgia, "Cormorant Garamond", "Times New Roman", serif',
  ios: 'Georgia',
  default: 'serif',
}) as string;

// Gold gradient used on primary CTAs / active pills (top → bottom).
export const GOLD_GRADIENT = [theme.gold2, theme.gold] as const;
