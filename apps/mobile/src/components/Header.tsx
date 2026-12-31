import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { serifFamily, type Theme } from '../theme';
import { useTheme } from '../ThemeContext';
import { MoonIcon, StarIcon, SunIcon } from './icons';

export type Screen = 'home' | 'grid';

const NAV: { label: string; screen: Screen }[] = [
  { label: 'Home', screen: 'home' },
  { label: 'Wait Times', screen: 'grid' },
];

// Sticky top bar: brand mark + nav pills + day/night toggle. Mirrors the web
// Header, including the ThemeToggle at the far right.
export function Header({ active, onNavigate }: { active: Screen; onNavigate: (s: Screen) => void }) {
  const { theme, mode, toggle } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);

  return (
    <View style={styles.header}>
      <Pressable style={styles.brand} onPress={() => onNavigate('home')}>
        <StarIcon size={24} color={theme.gold} />
        <Text style={styles.brandText}>
          <Text style={styles.brandInk}>Line</Text> <Text style={styles.brandGold}>Magic</Text>
        </Text>
      </Pressable>

      <View style={styles.right}>
        <View style={styles.nav}>
          {NAV.map((n) => {
            const isActive = active === n.screen;
            return (
              <Pressable
                key={n.screen}
                onPress={() => onNavigate(n.screen)}
                style={[styles.navPill, isActive && styles.navPillActive]}
              >
                <Text style={styles.navText}>{n.label}</Text>
              </Pressable>
            );
          })}
        </View>
        <Pressable
          onPress={toggle}
          style={styles.toggle}
          accessibilityLabel="Toggle day and night"
        >
          {mode === 'dark' ? (
            <MoonIcon size={18} color={theme.gold} />
          ) : (
            <SunIcon size={18} color={theme.gold} />
          )}
        </Pressable>
      </View>
    </View>
  );
}

const makeStyles = (theme: Theme) =>
  StyleSheet.create({
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      paddingHorizontal: 18,
      paddingVertical: 12,
      backgroundColor: theme.header,
      borderBottomWidth: 1,
      borderBottomColor: theme.line2,
    },
    brand: { flexDirection: 'row', alignItems: 'center', gap: 9, flexShrink: 1 },
    brandText: { fontFamily: serifFamily, fontSize: 24, fontWeight: '700', letterSpacing: 0.4 },
    brandInk: { color: theme.ink },
    brandGold: { color: theme.gold },
    right: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    nav: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 2,
      backgroundColor: theme.card2,
      borderWidth: 1,
      borderColor: theme.line2,
      borderRadius: 999,
      padding: 4,
    },
    navPill: {
      paddingVertical: 8,
      paddingHorizontal: 14,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: 'transparent',
    },
    navPillActive: {
      backgroundColor: theme.glow,
      borderColor: theme.line,
    },
    navText: { color: theme.ink, fontWeight: '700', fontSize: 14 },
    toggle: {
      width: 42,
      height: 42,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: theme.line,
      backgroundColor: theme.card2,
      alignItems: 'center',
      justifyContent: 'center',
    },
  });
