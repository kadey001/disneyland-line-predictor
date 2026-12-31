import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { RideHistoryEntry, WaitTimesResponse } from '@line-magic/shared';
import { client } from '../api';
import { serifFamily, type Theme } from '../theme';
import { useTheme } from '../ThemeContext';
import { buildRideList } from '../ride-list';
import { pacificDayHistory, rideStats, statusMeta, waitColor } from '../wait-format';
import { calculateWaitTimeTrends } from '../trend-calculator';
import { ForecastLineChart, TrendAreaChart, WaitTimeBarChart } from './charts';
import { TimeFilterSelector, type TimeFilter } from './TimeFilterSelector';
import { AlertCircleIcon, ChevronLeftIcon, HeartIcon } from './icons';
import { Footer } from './Footer';
import { loadJSON, saveJSON, STORAGE_KEYS } from '../storage';

// Ride detail screen, mirroring the web's RideDetailClient
// (src/components/ride-detail-client.tsx): back link, park pill + serif title +
// status pill, Save button, stat cards, range filter, and the chart panels.
// Fetches its own data with ride_id so the API returns the full 24h history.

// Port of the web's useFilteredRideHistory: ascending sort + trailing window.
function filterHistory(history: RideHistoryEntry[], filter: TimeFilter): RideHistoryEntry[] {
  const sorted = (history ?? [])
    .filter((h) => h.snapshotTime && !isNaN(new Date(h.snapshotTime).getTime()))
    .sort((a, b) => new Date(a.snapshotTime).getTime() - new Date(b.snapshotTime).getTime());
  if (filter === 'full-day') return sorted;

  const cutoff = new Date();
  switch (filter) {
    case 'last-30-mins':
      cutoff.setMinutes(cutoff.getMinutes() - 30);
      break;
    case 'last-hour':
      cutoff.setHours(cutoff.getHours() - 1);
      break;
    case 'last-2-hours':
      cutoff.setHours(cutoff.getHours() - 2);
      break;
    case 'last-4-hours':
      cutoff.setHours(cutoff.getHours() - 4);
      break;
    case 'last-8-hours':
      cutoff.setHours(cutoff.getHours() - 8);
      break;
  }
  return sorted.filter((h) => new Date(h.snapshotTime) >= cutoff);
}

export function RideDetailScreen({
  rideId,
  isFav,
  onToggleFav,
  onBack,
}: {
  rideId: string;
  isFav: (id: string) => boolean;
  onToggleFav: (id: string) => void;
  onBack: () => void;
}) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [data, setData] = useState<WaitTimesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [range, setRange] = useState<TimeFilter>('last-4-hours');

  useEffect(() => {
    loadJSON<TimeFilter>(STORAGE_KEYS.timeRange, 'last-4-hours').then((stored) => {
      setRange(stored);
    });
  }, []);

  const handleRangeChange = (newRange: TimeFilter) => {
    setRange(newRange);
    saveJSON(STORAGE_KEYS.timeRange, newRange);
  };

  const load = useCallback(async () => {
    if (!client) {
      setError('Set EXPO_PUBLIC_WAIT_TIMES_API_URL in apps/mobile/.env to load wait times.');
      setLoading(false);
      return;
    }
    try {
      setError(null);
      setData(await client.getWaitTimes({ rideId }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load ride data');
    } finally {
      setLoading(false);
    }
  }, [rideId]);

  useEffect(() => {
    load();
  }, [load]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const rides = useMemo(() => buildRideList(data), [data]);
  const ride = useMemo(() => rides.find((r) => r.id === rideId) ?? null, [rides, rideId]);

  const history = useMemo(
    () => filterHistory(data?.groupedRidesHistory?.[rideId] ?? [], range),
    [data, rideId, range],
  );
  const trends = useMemo(() => calculateWaitTimeTrends(history), [history]);
  // Stat cards ("Today's average", "Peak today", ...) use today's samples, not
  // the chart range, which only drives the charts below. Otherwise a short
  // persisted range with <2 samples hid the whole view, range picker included.
  const rideHistory = data?.groupedRidesHistory?.[rideId];
  const stats = useMemo(() => rideStats(pacificDayHistory(rideHistory ?? [])), [rideHistory]);

  const live = data?.liveWaitTime?.find((l) => l.rideId === rideId);
  // Prefer our model's forward forecast (ride_prediction, served as
  // groupedPredictions). Map each point to the forecast-chart shape; the P25/P75
  // band becomes a rough confidence % (tighter band = higher confidence). Falls
  // back to any legacy per-live `forecast` if predictions aren't present yet.
  const forecast = useMemo(() => {
    const preds = data?.groupedPredictions?.[rideId];
    if (preds && preds.length) {
      return preds.map((p) => {
        const spread = p.upperWait - p.lowerWait;
        const denom = 2 * p.predictedWait + 1;
        const percentage = Math.max(0, Math.min(99, Math.round((1 - spread / denom) * 100)));
        return { time: p.targetTime, waitTime: p.predictedWait, percentage };
      });
    }
    return live?.forecast;
  }, [data, rideId, live?.forecast]);

  const backLink = (
    <Pressable style={styles.back} onPress={onBack} hitSlop={8}>
      <ChevronLeftIcon size={17} color={theme.ink2} />
      <Text style={styles.backText}>All attractions</Text>
    </Pressable>
  );

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={theme.gold} />
      </View>
    );
  }

  if (error || !ride) {
    return (
      <ScrollView contentContainerStyle={styles.content}>
        {backLink}
        <ClosedShell
          title={error ? 'Something went wrong' : 'Attraction not found'}
          message={
            error ??
            "We couldn't find live data for this attraction. It may have been renamed or removed."
          }
        />
        <Footer />
      </ScrollView>
    );
  }

  const status = statusMeta(ride.status, ride.waitTime, theme);
  const hasData = ride.isOpen && stats.hasData;
  const current = ride.waitTime ?? stats.current;
  const trendText =
    current < stats.avg
      ? "Currently below today's average — a great time to hop in line."
      : current > stats.avg
        ? "Running a little above today's average right now."
        : "Right around today's average pace.";
  const saved = isFav(ride.id);

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.ink3} />}
    >
      {backLink}

      <View style={styles.head}>
        <View style={styles.headLeft}>
          <View style={styles.parkPill}>
            <View style={[styles.parkDot, { backgroundColor: ride.hue }]} />
            <Text style={styles.parkLabel}>{ride.parkLabel}</Text>
          </View>
          <Text style={styles.title}>{ride.name}</Text>
          <View style={[styles.statusPill, { backgroundColor: status.bg }]}>
            <View style={[styles.statusDot, { backgroundColor: status.color }]} />
            <Text style={[styles.statusText, { color: status.color }]}>{status.label}</Text>
          </View>
        </View>
        <Pressable style={styles.saveBtn} onPress={() => onToggleFav(ride.id)}>
          <HeartIcon size={17} filled={saved} accent={theme.gold} outline={theme.ink2} />
          <Text style={styles.saveText}>{saved ? 'Saved' : 'Save'}</Text>
        </Pressable>
      </View>

      {hasData ? (
        <>
          <View style={styles.statGrid}>
            <View style={[styles.statCard, styles.statCardNow]}>
              <Text style={styles.statLabel}>RIGHT NOW</Text>
              <View style={styles.statValueRow}>
                <Text style={[styles.statValueBig, { color: waitColor(current, theme) }]}>{current}</Text>
                <Text style={styles.statUnit}>min</Text>
              </View>
            </View>
            <View style={styles.statCard}>
              <Text style={styles.statLabel}>{"TODAY'S AVERAGE"}</Text>
              <View style={styles.statValueRow}>
                <Text style={[styles.statValue, { color: theme.ink }]}>{stats.avg}</Text>
                <Text style={styles.statUnit}>min</Text>
              </View>
            </View>
            <View style={styles.statCard}>
              <Text style={styles.statLabel}>PEAK TODAY</Text>
              <View style={styles.statValueRow}>
                <Text style={[styles.statValue, { color: theme.busy }]}>{stats.peak}</Text>
                <Text style={styles.statUnit}>min</Text>
              </View>
              <Text style={styles.statHint}>around {stats.peakTime}</Text>
            </View>
            <View style={styles.statCard}>
              <Text style={styles.statLabel}>BEST WINDOW</Text>
              <View style={styles.statValueRow}>
                <Text style={[styles.statValue, { color: theme.open }]}>{stats.best}</Text>
                <Text style={styles.statUnit}>min</Text>
              </View>
              <Text style={styles.statHint}>around {stats.bestTime}</Text>
            </View>
          </View>

          <View style={styles.rangeRow}>
            <Text style={styles.rangeLabel}>Range</Text>
            <TimeFilterSelector value={range} onValueChange={handleRangeChange} />
          </View>

          <View style={styles.panel}>
            <View style={styles.panelHead}>
              <Text style={styles.panelTitle}>Wait time through the day</Text>
              <View style={styles.legend}>
                <LegendDot color={theme.open} label="Light" />
                <LegendDot color={theme.mod} label="Moderate" />
                <LegendDot color={theme.busy} label="Busy" />
              </View>
            </View>
            <WaitTimeBarChart history={history} />
          </View>

          {trends.length >= 2 && (
            <View style={styles.panel}>
              <Text style={styles.panelTitle}>How the line is moving</Text>
              <Text style={styles.panelSub}>{trendText}</Text>
              <TrendAreaChart trends={trends} />
            </View>
          )}

          {forecast && forecast.length >= 2 && (
            <View style={styles.panel}>
              <Text style={styles.panelTitle}>Predicted wait ahead</Text>
              <Text style={styles.panelSub}>
                {"Our model's best guess at how this line will move later today."}
              </Text>
              <ForecastLineChart forecast={forecast} />
            </View>
          )}
        </>
      ) : (
        <ClosedShell
          title={status.label === 'Open' ? 'Not enough data yet' : 'Currently unavailable'}
          message="Live wait data isn't available for this attraction right now. Check back soon — the magic returns shortly."
        />
      )}

      <Footer />
    </ScrollView>
  );
}

function LegendDot({ color, label }: { color: string; label: string }) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return (
    <View style={styles.legendItem}>
      <View style={[styles.legendDot, { backgroundColor: color }]} />
      <Text style={styles.legendText}>{label}</Text>
    </View>
  );
}

function ClosedShell({ title, message }: { title: string; message: string }) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return (
    <View style={styles.closedShell}>
      <View style={styles.closedIcon}>
        <AlertCircleIcon size={28} color={theme.ink3} />
      </View>
      <Text style={styles.closedTitle}>{title}</Text>
      <Text style={styles.closedText}>{message}</Text>
    </View>
  );
}

const makeStyles = (theme: Theme) =>
  StyleSheet.create({
  content: { paddingHorizontal: 16, paddingTop: 20, paddingBottom: 20 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  back: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingVertical: 8,
    marginBottom: 10,
    alignSelf: 'flex-start',
  },
  backText: { color: theme.ink2, fontWeight: '700', fontSize: 14.5 },
  head: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 14,
    marginBottom: 18,
  },
  headLeft: { flex: 1, minWidth: 0 },
  parkPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    alignSelf: 'flex-start',
    paddingVertical: 5,
    paddingHorizontal: 11,
    borderRadius: 999,
    backgroundColor: theme.card2,
    borderWidth: 1,
    borderColor: theme.line2,
    marginBottom: 11,
  },
  parkDot: { width: 8, height: 8, borderRadius: 4 },
  parkLabel: { fontSize: 12.5, fontWeight: '700', color: theme.ink2 },
  title: {
    fontFamily: serifFamily,
    fontWeight: '700',
    fontSize: 34,
    lineHeight: 38,
    letterSpacing: -0.4,
    color: theme.ink,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    alignSelf: 'flex-start',
    paddingVertical: 5,
    paddingHorizontal: 12,
    borderRadius: 999,
    marginTop: 12,
  },
  statusDot: { width: 7, height: 7, borderRadius: 3.5 },
  statusText: { fontSize: 13, fontWeight: '700' },
  saveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingVertical: 11,
    paddingHorizontal: 18,
    borderRadius: 999,
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.line,
  },
  saveText: { color: theme.ink, fontWeight: '700', fontSize: 14.5 },
  statGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 16 },
  statCard: {
    flexBasis: '47%',
    flexGrow: 1,
    padding: 18,
    borderRadius: 18,
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.line,
    shadowColor: '#3c5aa0',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.08,
    shadowRadius: 16,
    elevation: 1,
  },
  statCardNow: { backgroundColor: theme.card3 },
  statLabel: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.5,
    color: theme.ink3,
    marginBottom: 8,
  },
  statValueRow: { flexDirection: 'row', alignItems: 'baseline', gap: 5 },
  statValueBig: { fontWeight: '800', fontSize: 46, lineHeight: 48, fontVariant: ['tabular-nums'] },
  statValue: { fontWeight: '800', fontSize: 34, lineHeight: 36, fontVariant: ['tabular-nums'] },
  statUnit: { fontSize: 14, color: theme.ink3, fontWeight: '600' },
  statHint: { fontSize: 12.5, color: theme.ink3, marginTop: 5 },
  rangeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 16,
  },
  rangeLabel: { fontSize: 13, fontWeight: '700', color: theme.ink3 },
  panel: {
    padding: 18,
    borderRadius: 22,
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.line,
    marginBottom: 14,
    shadowColor: '#3c5aa0',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.09,
    shadowRadius: 20,
    elevation: 2,
  },
  panelHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 14,
  },
  panelTitle: { fontFamily: serifFamily, fontWeight: '700', fontSize: 24, color: theme.ink },
  panelSub: { fontSize: 14, color: theme.ink2, marginTop: 3, marginBottom: 12 },
  legend: { flexDirection: 'row', gap: 14 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legendDot: { width: 9, height: 9, borderRadius: 3 },
  legendText: { fontSize: 12, color: theme.ink3, fontWeight: '600' },
  closedShell: {
    alignItems: 'center',
    paddingVertical: 60,
    paddingHorizontal: 24,
    borderRadius: 22,
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.line,
  },
  closedIcon: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: theme.card2,
    borderWidth: 1,
    borderColor: theme.line2,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  closedTitle: { fontFamily: serifFamily, fontSize: 27, color: theme.ink, marginBottom: 6 },
  closedText: { fontSize: 15, color: theme.ink3, maxWidth: 380, textAlign: 'center', lineHeight: 22 },
  });
