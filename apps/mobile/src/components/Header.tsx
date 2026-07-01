import { Pressable, StyleSheet, Text, View } from 'react-native';
import { serifFamily, theme } from '../theme';
import { StarIcon } from './icons';

export type Screen = 'home' | 'grid';

const NAV: { label: string; screen: Screen }[] = [
  { label: 'Home', screen: 'home' },
  { label: 'Wait Times', screen: 'grid' },
];

// Sticky top bar: brand mark + nav pills. Mirrors the web Header (minus the
// theme toggle — the mobile app ships the light theme only for now).
export function Header({ active, onNavigate }: { active: Screen; onNavigate: (s: Screen) => void }) {
  return (
    <View style={styles.header}>
      <Pressable style={styles.brand} onPress={() => onNavigate('home')}>
        <StarIcon size={24} />
        <Text style={styles.brandText}>
          <Text style={styles.brandInk}>Line</Text> <Text style={styles.brandGold}>Magic</Text>
        </Text>
      </Pressable>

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
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 14,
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
});
