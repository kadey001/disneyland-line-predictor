import { useEffect, useRef } from 'react';
import { Animated, Platform, StyleSheet, type DimensionValue } from 'react-native';
import { useTheme } from '../ThemeContext';

// react-native-web has no native animated module; useNativeDriver logs a warning
// and falls back to JS there, so only enable it on native.
const USE_NATIVE_DRIVER = Platform.OS !== 'web';

// Decorative night-sky layer — twinkling stars + a few gold fireflies, shown
// only in dark mode. Mirrors the web SkyBackground: positions come from a seeded
// RNG evaluated once at module load, so they're stable across renders. Purely
// decorative and non-interactive; sits behind the app content, above the sky
// gradient.

function rng(seed: number) {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let x = Math.imul(t ^ (t >>> 15), 1 | t);
    x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

const R = rng(20240707);

interface Spec {
  left: DimensionValue;
  top: DimensionValue;
  size: number;
  op: number;
  dur: number;
  delay: number;
  color: string;
  glow: string;
}

const pct = (v: number): DimensionValue => `${v.toFixed(2)}%` as DimensionValue;

const STARS: Spec[] = Array.from({ length: 54 }, () => ({
  left: pct(R() * 100),
  top: pct(R() * 94),
  size: 0.8 + R() * 2.2,
  op: 0.3 + R() * 0.7,
  dur: 3000 + R() * 4000,
  delay: R() * 5000,
  color: 'rgba(255,255,255,0.95)',
  glow: 'rgba(255,255,255,0.9)',
}));

const FIREFLIES: Spec[] = Array.from({ length: 12 }, () => ({
  left: pct(R() * 100),
  top: pct(18 + R() * 72),
  size: 2 + R() * 3,
  op: 0.7 + R() * 0.3,
  dur: 7000 + R() * 6000,
  delay: R() * 8000,
  color: 'rgba(247,228,171,0.95)',
  glow: 'rgba(247,228,171,0.95)',
}));

function Twinkle({ left, top, size, op, dur, delay, color, glow }: Spec) {
  const opacity = useRef(new Animated.Value(op)).current;
  useEffect(() => {
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: op * 0.25, duration: dur / 2, useNativeDriver: USE_NATIVE_DRIVER }),
        Animated.timing(opacity, { toValue: op, duration: dur / 2, useNativeDriver: USE_NATIVE_DRIVER }),
      ]),
    );
    const timer = setTimeout(() => anim.start(), delay);
    return () => {
      clearTimeout(timer);
      anim.stop();
    };
  }, [opacity, op, dur, delay]);

  return (
    <Animated.View
      style={{
        position: 'absolute',
        left,
        top,
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: color,
        opacity,
        pointerEvents: 'none',
        shadowColor: glow,
        shadowOpacity: 1,
        shadowRadius: size * 2,
        shadowOffset: { width: 0, height: 0 },
      }}
    />
  );
}

export function Starfield() {
  const { mode } = useTheme();
  if (mode !== 'dark') return null;

  return (
    <Animated.View style={[StyleSheet.absoluteFill, styles.layer]}>
      {STARS.map((s, i) => (
        <Twinkle key={`s${i}`} {...s} />
      ))}
      {FIREFLIES.map((f, i) => (
        <Twinkle key={`f${i}`} {...f} />
      ))}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  layer: { pointerEvents: 'none' },
});
