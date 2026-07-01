import Svg, { Circle, Line, Path, Polyline } from 'react-native-svg';
import { theme } from '../theme';

// SVG icons ported from the web app's inline <svg> glyphs, rendered with
// react-native-svg so they match on native and in the Expo web preview.

interface IconProps {
  size?: number;
  color?: string;
}

// Four-point sparkle/star — the Line Magic brand mark.
export function StarIcon({ size = 24, color = theme.gold }: IconProps) {
  return (
    <Svg viewBox="0 0 24 24" width={size} height={size}>
      <Path d="M12 2 L13.7 9.1 L21 11 L13.7 12.9 L12 22 L10.3 12.9 L3 11 L10.3 9.1 Z" fill={color} />
    </Svg>
  );
}

export function ClockIcon({ size = 22, color = theme.gold2 }: IconProps) {
  return (
    <Svg viewBox="0 0 24 24" width={size} height={size}>
      <Circle cx="12" cy="12" r="9" stroke={color} strokeWidth={2} fill="none" />
      <Polyline
        points="12 7 12 12 16 14"
        stroke={color}
        strokeWidth={2}
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function TrendIcon({ size = 22, color = theme.gold2 }: IconProps) {
  return (
    <Svg viewBox="0 0 24 24" width={size} height={size}>
      <Polyline
        points="3 17 9 11 13 15 21 6"
        stroke={color}
        strokeWidth={2}
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Polyline
        points="15 6 21 6 21 12"
        stroke={color}
        strokeWidth={2}
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function SparkleIcon({ size = 22, color = theme.gold2 }: IconProps) {
  return (
    <Svg viewBox="0 0 24 24" width={size} height={size}>
      <Path d="M12 2 L13.6 9.2 L21 11 L13.6 12.8 L12 22 L10.4 12.8 L3 11 L10.4 9.2 Z" fill={color} />
    </Svg>
  );
}

export function SearchIcon({ size = 18, color = theme.ink3 }: IconProps) {
  return (
    <Svg viewBox="0 0 24 24" width={size} height={size}>
      <Circle cx="11" cy="11" r="7" stroke={color} strokeWidth={2} fill="none" />
      <Line x1="21" y1="21" x2="16.5" y2="16.5" stroke={color} strokeWidth={2} strokeLinecap="round" />
    </Svg>
  );
}

export function ArrowRightIcon({ size = 19, color = '#1a1330' }: IconProps) {
  return (
    <Svg viewBox="0 0 24 24" width={size} height={size}>
      <Line x1="5" y1="12" x2="18" y2="12" stroke={color} strokeWidth={2.4} strokeLinecap="round" />
      <Polyline
        points="12 5 19 12 12 19"
        stroke={color}
        strokeWidth={2.4}
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function HeartIcon({ size = 16, filled = false }: IconProps & { filled?: boolean }) {
  const d = 'M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 1 0-7.8 7.8l1.1 1L12 21l7.7-7.6 1.1-1a5.5 5.5 0 0 0 0-7.8Z';
  return (
    <Svg viewBox="0 0 24 24" width={size} height={size}>
      <Path
        d={d}
        fill={filled ? theme.gold : 'none'}
        stroke={filled ? theme.gold : theme.ink3}
        strokeWidth={filled ? 1.5 : 2}
      />
    </Svg>
  );
}

// Upward arrow glyph; rotate via the `rot` prop (0 up, 180 down, 90 flat).
export function TrendArrowIcon({ size = 13, color = theme.ink3, rot = 0 }: IconProps & { rot?: number }) {
  return (
    <Svg viewBox="0 0 24 24" width={size} height={size} style={{ transform: [{ rotate: `${rot}deg` }] }}>
      <Path d="M12 4 L19 14 L13.5 14 L13.5 20 L10.5 20 L10.5 14 L5 14 Z" fill={color} />
    </Svg>
  );
}

export function ChevronLeftIcon({ size = 17, color = theme.ink2 }: IconProps) {
  return (
    <Svg viewBox="0 0 24 24" width={size} height={size}>
      <Polyline
        points="15 18 9 12 15 6"
        stroke={color}
        strokeWidth={2.2}
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

// Alert circle used by the detail screen's "unavailable" shell.
export function AlertCircleIcon({ size = 28, color = theme.ink3 }: IconProps) {
  return (
    <Svg viewBox="0 0 24 24" width={size} height={size}>
      <Circle cx="12" cy="12" r="9" stroke={color} strokeWidth={2} fill="none" />
      <Line x1="12" y1="7" x2="12" y2="13" stroke={color} strokeWidth={2} strokeLinecap="round" />
      <Circle cx="12" cy="16.5" r="0.6" fill={color} />
    </Svg>
  );
}
