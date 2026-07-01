import { useMemo, useState } from 'react';
import {
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { goldGradient, serifFamily, type Theme } from '../theme';
import { useTheme } from '../ThemeContext';
import { PARKS } from '../parks';
import type { RideVM } from '../ride-list';
import { RideCard } from './RideCard';
import { Footer } from './Footer';
import { SearchIcon } from './icons';

type SortKey = 'short' | 'long' | 'park' | 'az';

const SORTS: { key: SortKey; label: string }[] = [
  { key: 'short', label: 'Shortest' },
  { key: 'long', label: 'Longest' },
  { key: 'park', label: 'By park' },
  { key: 'az', label: 'A–Z' },
];

// Open rides sort ahead of closed ones regardless of the chosen order.
const rank = (r: RideVM) => (r.isOpen ? 0 : 1);

// The overview grid, mirroring the web WaitTimesGrid: search, sort segmented
// control, park filter chips, and the ride cards.
export function WaitTimesScreen({
  rides,
  isFav,
  onToggleFav,
  onPressRide,
  refreshing,
  onRefresh,
}: {
  rides: RideVM[];
  isFav: (id: string) => boolean;
  onToggleFav: (id: string) => void;
  onPressRide: (id: string) => void;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<SortKey>('short');
  const [park, setPark] = useState<string>('all');

  const parkCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const r of rides) counts[r.parkName] = (counts[r.parkName] ?? 0) + 1;
    return counts;
  }, [rides]);

  const filtered = useMemo(() => {
    let list = rides.slice();
    if (park !== 'all') list = list.filter((r) => r.parkName === park);
    const query = q.trim().toLowerCase();
    if (query) {
      list = list.filter(
        (r) => r.name.toLowerCase().includes(query) || r.parkLabel.toLowerCase().includes(query),
      );
    }
    const waitAsc = (r: RideVM) => (r.waitTime == null ? Number.POSITIVE_INFINITY : r.waitTime);
    const waitDesc = (r: RideVM) => (r.waitTime == null ? -1 : r.waitTime);
    if (sort === 'short') list.sort((a, b) => rank(a) - rank(b) || waitAsc(a) - waitAsc(b));
    else if (sort === 'long') list.sort((a, b) => rank(a) - rank(b) || waitDesc(b) - waitDesc(a));
    else if (sort === 'park') list.sort((a, b) => a.parkLabel.localeCompare(b.parkLabel) || a.name.localeCompare(b.name));
    else list.sort((a, b) => a.name.localeCompare(b.name));
    return list;
  }, [rides, park, q, sort]);

  const header = (
    <View>
      <Text style={styles.h2}>Tonight at the Park</Text>
      <Text style={styles.sub}>{filtered.length} attractions · tap any ride for full trends</Text>

      <View style={styles.searchWrap}>
        <View style={styles.searchIcon}>
          <SearchIcon size={18} color={theme.ink3} />
        </View>
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder="Search attractions or parks…"
          placeholderTextColor={theme.ink3}
          style={styles.search}
        />
      </View>

      <View style={styles.sortBar}>
        {SORTS.map((s) => {
          const active = sort === s.key;
          return (
            <Pressable key={s.key} onPress={() => setSort(s.key)} style={styles.segWrap}>
              {active ? (
                <LinearGradient colors={goldGradient(theme)} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={styles.seg}>
                  <Text style={styles.segTextActive}>{s.label}</Text>
                </LinearGradient>
              ) : (
                <View style={styles.seg}>
                  <Text style={styles.segText}>{s.label}</Text>
                </View>
              )}
            </Pressable>
          );
        })}
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chipRow}
      >
        <Chip
          active={park === 'all'}
          hue={theme.gold}
          label="All Parks"
          count={rides.length}
          gold
          onPress={() => setPark('all')}
        />
        {PARKS.map((p) => (
          <Chip
            key={p.name}
            active={park === p.name}
            hue={p.hue}
            label={p.label}
            count={parkCounts[p.name] ?? 0}
            onPress={() => setPark(p.name)}
          />
        ))}
      </ScrollView>
    </View>
  );

  return (
    <FlatList
      data={filtered}
      keyExtractor={(item) => item.id}
      contentContainerStyle={styles.list}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.ink3} />}
      ListHeaderComponent={header}
      renderItem={({ item }) => (
        <RideCard ride={item} isFav={isFav(item.id)} onToggleFav={onToggleFav} onPress={onPressRide} />
      )}
      ListEmptyComponent={
        <View style={styles.empty}>
          <Text style={styles.emptyTitle}>No attractions found</Text>
          <Text style={styles.emptyText}>Try a different search or park.</Text>
        </View>
      }
      ListFooterComponent={<Footer />}
    />
  );
}

function Chip({
  active,
  hue,
  label,
  count,
  gold,
  onPress,
}: {
  active: boolean;
  hue: string;
  label: string;
  count: number;
  gold?: boolean;
  onPress: () => void;
}) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const inner = (
    <>
      <View style={[styles.chipDot, { backgroundColor: hue }]} />
      <Text style={[styles.chipLabel, active && gold && styles.chipLabelActiveGold]}>{label}</Text>
      <Text style={[styles.chipCount, active && gold && styles.chipLabelActiveGold]}>{count}</Text>
    </>
  );
  if (active && gold) {
    return (
      <Pressable onPress={onPress} style={styles.chipWrap}>
        <LinearGradient colors={goldGradient(theme)} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={styles.chip}>
          {inner}
        </LinearGradient>
      </Pressable>
    );
  }
  return (
    <Pressable
      onPress={onPress}
      style={[styles.chip, styles.chipInactive, active && { backgroundColor: theme.card3, borderColor: hue }]}
    >
      {inner}
    </Pressable>
  );
}

const makeStyles = (theme: Theme) =>
  StyleSheet.create({
  list: { paddingHorizontal: 16, paddingTop: 24, paddingBottom: 20 },
  h2: { fontFamily: serifFamily, fontWeight: '700', fontSize: 34, color: theme.ink, letterSpacing: -0.3 },
  sub: { marginTop: 7, color: theme.ink2, fontSize: 15 },
  searchWrap: { marginTop: 18, justifyContent: 'center' },
  searchIcon: { position: 'absolute', left: 15, zIndex: 1 },
  search: {
    height: 48,
    paddingLeft: 44,
    paddingRight: 16,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.line,
    backgroundColor: theme.card,
    color: theme.ink,
    fontSize: 15,
  },
  sortBar: {
    flexDirection: 'row',
    gap: 4,
    marginTop: 12,
    backgroundColor: theme.card2,
    borderWidth: 1,
    borderColor: theme.line2,
    borderRadius: 14,
    padding: 4,
  },
  segWrap: { flex: 1 },
  seg: { paddingVertical: 9, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  segText: { color: theme.ink2, fontWeight: '700', fontSize: 13.5 },
  segTextActive: { color: '#1a1330', fontWeight: '700', fontSize: 13.5 },
  chipRow: { gap: 8, paddingTop: 14, paddingBottom: 4, paddingRight: 4 },
  chipWrap: {},
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 9,
    paddingHorizontal: 15,
    borderRadius: 999,
  },
  chipInactive: { backgroundColor: theme.card2, borderWidth: 1, borderColor: theme.line2 },
  chipDot: { width: 9, height: 9, borderRadius: 4.5 },
  chipLabel: { color: theme.ink2, fontWeight: '700', fontSize: 13.5 },
  chipLabelActiveGold: { color: '#1a1330' },
  chipCount: { color: theme.ink3, fontWeight: '700', fontSize: 12 },
  empty: { alignItems: 'center', paddingVertical: 60, paddingHorizontal: 20 },
  emptyTitle: { fontFamily: serifFamily, fontSize: 26, color: theme.ink2, marginBottom: 6 },
  emptyText: { fontSize: 15, color: theme.ink3 },
  });
