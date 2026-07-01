import { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { goldGradient, serifFamily, type Theme } from '../theme';
import { useTheme } from '../ThemeContext';
import type { ParkSummary, RideVM } from '../ride-list';
import { ArrowRightIcon, ClockIcon, SparkleIcon, StarIcon, TrendIcon } from './icons';
import { Footer } from './Footer';

const FEATURES = [
  { title: 'Live Wait Times', text: 'Real-time queues for every attraction, refreshed throughout the day.', Icon: ClockIcon },
  { title: 'Hourly Trends', text: 'See how each line rises and falls, so you can find the perfect window.', Icon: TrendIcon },
  { title: 'Smart Picks', text: 'We surface the shortest waits right now, so you never have to guess.', Icon: SparkleIcon },
];

// The marketing home screen, mirroring the web HomeClient: hero, CTAs, a
// "Shortest waits right now" card, the feature grid, and a summary strip.
export function HomeScreen({
  picks,
  summary,
  onExplore,
  onPressRide,
}: {
  picks: RideVM[];
  summary: ParkSummary;
  onExplore: () => void;
  onPressRide: (id: string) => void;
}) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);

  return (
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <View style={styles.hero}>
        <Text style={styles.h1}>
          <Text style={styles.h1Ink}>Less waiting,{'\n'}</Text>
          <Text style={styles.h1Gold}>more wonder.</Text>
        </Text>
        <Text style={styles.lede}>
          Live wait times, hour-by-hour trends, and the shortest lines right now — for every ride in
          the park. Spend your day on the attractions, not in the queue.
        </Text>

        <View style={styles.ctaRow}>
          <Pressable onPress={onExplore}>
            <LinearGradient colors={goldGradient(theme)} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={styles.ctaPrimary}>
              <Text style={styles.ctaPrimaryText}>Explore wait times</Text>
              <ArrowRightIcon size={18} />
            </LinearGradient>
          </Pressable>
          {/* Mirrors the web: peek at the busiest ride's detail when one exists. */}
          <Pressable
            style={styles.ctaSecondary}
            onPress={() => (summary.busiestId ? onPressRide(summary.busiestId) : onExplore())}
          >
            <Text style={styles.ctaSecondaryText}>Peek at a ride</Text>
          </Pressable>
        </View>

        {picks.length > 0 && (
          <View style={styles.picksCard}>
            <View style={styles.picksHead}>
              <View style={styles.picksTitleRow}>
                <StarIcon size={16} color={theme.gold} />
                <Text style={styles.picksTitle}>SHORTEST WAITS RIGHT NOW</Text>
              </View>
              <Text style={styles.picksHint}>tap to view</Text>
            </View>
            <View style={{ gap: 7 }}>
              {picks.map((p, i) => (
                <Pressable key={p.id} style={styles.pickRow} onPress={() => onPressRide(p.id)}>
                  <View style={styles.pickRank}>
                    <Text style={styles.pickRankText}>{i + 1}</Text>
                  </View>
                  <View style={styles.pickBody}>
                    <Text style={styles.pickName} numberOfLines={1}>
                      {p.name}
                    </Text>
                    <View style={styles.pickPark}>
                      <View style={[styles.pickDot, { backgroundColor: p.hue }]} />
                      <Text style={styles.pickParkText}>{p.parkLabel}</Text>
                    </View>
                  </View>
                  <View style={styles.pickWait}>
                    <Text style={styles.pickWaitNum}>{p.waitTime}</Text>
                    <Text style={styles.pickWaitUnit}>min</Text>
                  </View>
                </Pressable>
              ))}
            </View>
          </View>
        )}
      </View>

      <View style={styles.features}>
        {FEATURES.map(({ title, text, Icon }) => (
          <View key={title} style={styles.featureCard}>
            <View style={styles.featureIcon}>
              <Icon size={22} color={theme.gold2} />
            </View>
            <Text style={styles.featureTitle}>{title}</Text>
            <Text style={styles.featureText}>{text}</Text>
          </View>
        ))}
      </View>

      {summary.openCount > 0 && (
        <View style={styles.summary}>
          <Text style={styles.summaryText}>
            <Text style={styles.summaryStrong}>{summary.openCount}</Text> open
          </Text>
          <Text style={styles.summaryDot}>·</Text>
          <Text style={styles.summaryText}>
            Avg <Text style={styles.summaryStrong}>{summary.avgWait} min</Text>
          </Text>
          <Text style={styles.summaryDot}>·</Text>
          <Text style={styles.summaryText} numberOfLines={1}>
            Busiest <Text style={styles.summaryStrong}>{summary.busiest}</Text>
          </Text>
        </View>
      )}

      <Footer />
    </ScrollView>
  );
}

const makeStyles = (theme: Theme) =>
  StyleSheet.create({
  content: { paddingBottom: 8 },
  hero: { paddingHorizontal: 20, paddingTop: 34, alignItems: 'center' },
  h1: { textAlign: 'center', fontFamily: serifFamily },
  h1Ink: { fontFamily: serifFamily, fontSize: 46, fontWeight: '700', color: theme.ink, lineHeight: 50 },
  h1Gold: { fontFamily: serifFamily, fontSize: 46, fontWeight: '700', color: theme.gold, lineHeight: 50 },
  lede: {
    maxWidth: 600,
    textAlign: 'center',
    marginTop: 22,
    fontSize: 16,
    lineHeight: 25,
    color: theme.ink2,
  },
  ctaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, justifyContent: 'center', marginTop: 26 },
  ctaPrimary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 15,
    paddingHorizontal: 24,
    borderRadius: 999,
  },
  ctaPrimaryText: { color: '#1a1330', fontWeight: '800', fontSize: 16 },
  ctaSecondary: {
    justifyContent: 'center',
    paddingVertical: 15,
    paddingHorizontal: 22,
    borderRadius: 999,
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.line,
  },
  ctaSecondaryText: { color: theme.ink, fontWeight: '700', fontSize: 15.5 },
  picksCard: {
    width: '100%',
    maxWidth: 560,
    marginTop: 36,
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.line,
    borderRadius: 22,
    padding: 20,
    shadowColor: '#3c5aa0',
    shadowOffset: { width: 0, height: 16 },
    shadowOpacity: 0.12,
    shadowRadius: 30,
    elevation: 3,
  },
  picksHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  picksTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 9, flexShrink: 1 },
  picksTitle: { fontWeight: '800', fontSize: 13, letterSpacing: 0.6, color: theme.ink2 },
  picksHint: { fontSize: 12.5, color: theme.ink3, fontWeight: '600' },
  pickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
    padding: 11,
    borderRadius: 14,
    backgroundColor: theme.card2,
  },
  pickRank: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: theme.glow,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pickRankText: { color: theme.goldDeep, fontWeight: '800', fontSize: 13 },
  pickBody: { flex: 1, minWidth: 0 },
  pickName: { fontWeight: '700', fontSize: 15, color: theme.ink },
  pickPark: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  pickDot: { width: 7, height: 7, borderRadius: 3.5 },
  pickParkText: { fontSize: 12.5, color: theme.ink3 },
  pickWait: { flexDirection: 'row', alignItems: 'baseline' },
  pickWaitNum: { fontWeight: '800', fontSize: 21, color: theme.open },
  pickWaitUnit: { fontSize: 12, color: theme.ink3, marginLeft: 3 },
  features: { paddingHorizontal: 20, paddingTop: 32, gap: 12 },
  featureCard: {
    padding: 20,
    borderRadius: 20,
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.line,
    gap: 11,
    shadowColor: '#3c5aa0',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.08,
    shadowRadius: 18,
    elevation: 1,
  },
  featureIcon: {
    width: 46,
    height: 46,
    borderRadius: 14,
    backgroundColor: theme.glow,
    borderWidth: 1,
    borderColor: theme.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  featureTitle: { fontFamily: serifFamily, fontWeight: '700', fontSize: 23, color: theme.ink, marginTop: 2 },
  featureText: { fontSize: 14.5, lineHeight: 22, color: theme.ink3 },
  summary: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    marginHorizontal: 20,
    marginTop: 18,
    paddingVertical: 16,
    paddingHorizontal: 22,
    borderRadius: 18,
    backgroundColor: theme.card2,
    borderWidth: 1,
    borderColor: theme.line2,
  },
  summaryText: { fontSize: 13.5, color: theme.ink2 },
  summaryStrong: { color: theme.ink, fontWeight: '800' },
  summaryDot: { color: theme.ink3 },
  });
