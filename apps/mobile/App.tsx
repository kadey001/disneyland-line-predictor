import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, SafeAreaView, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { LinearGradient } from 'expo-linear-gradient';
import type { WaitTimesResponse } from '@line-magic/shared';
import { client } from './src/api';
import { buildRideList, shortestPicks, summarize } from './src/ride-list';
import { Header, type Screen } from './src/components/Header';
import { HomeScreen } from './src/components/HomeScreen';
import { WaitTimesScreen } from './src/components/WaitTimesScreen';
import { RideDetailScreen } from './src/components/RideDetailScreen';
import { Starfield } from './src/components/Starfield';
import { ThemeProvider, useTheme } from './src/ThemeContext';

export default function App() {
  return (
    <ThemeProvider>
      <AppContent />
    </ThemeProvider>
  );
}

function AppContent() {
  const { theme, mode } = useTheme();

  const [data, setData] = useState<WaitTimesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [screen, setScreen] = useState<Screen>('home');
  // When set, the detail screen for this ride overlays the grid tab.
  const [detailRideId, setDetailRideId] = useState<string | null>(null);
  const [favs, setFavs] = useState<Set<string>>(() => new Set());

  const load = useCallback(async () => {
    if (!client) {
      setError('Set EXPO_PUBLIC_WAIT_TIMES_API_URL in apps/mobile/.env to load wait times.');
      setLoading(false);
      return;
    }
    try {
      setError(null);
      setData(await client.getWaitTimes());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load wait times');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const isFav = useCallback((id: string) => favs.has(id), [favs]);
  const toggleFav = useCallback((id: string) => {
    setFavs((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const navigate = useCallback((s: Screen) => {
    setDetailRideId(null);
    setScreen(s);
  }, []);

  const openRide = useCallback((id: string) => {
    setScreen('grid');
    setDetailRideId(id);
  }, []);

  const rides = useMemo(() => buildRideList(data), [data]);
  const picks = useMemo(() => shortestPicks(rides, 3), [rides]);
  const summary = useMemo(() => summarize(rides), [rides]);

  return (
    <View style={styles.root}>
      <LinearGradient
        colors={[theme.sky1, theme.sky2, theme.sky3]}
        locations={[0, 0.48, 1]}
        style={StyleSheet.absoluteFill}
      />
      <Starfield />
      <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
      <SafeAreaView style={styles.safe}>
        <Header active={screen} onNavigate={navigate} />

        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={theme.gold} />
          </View>
        ) : error ? (
          <View style={styles.center}>
            <Text style={[styles.error, { color: theme.busy }]}>{error}</Text>
          </View>
        ) : detailRideId ? (
          <RideDetailScreen
            rideId={detailRideId}
            isFav={isFav}
            onToggleFav={toggleFav}
            onBack={() => setDetailRideId(null)}
          />
        ) : screen === 'home' ? (
          <HomeScreen
            picks={picks}
            summary={summary}
            onExplore={() => setScreen('grid')}
            onPressRide={openRide}
          />
        ) : (
          <WaitTimesScreen
            rides={rides}
            isFav={isFav}
            onToggleFav={toggleFav}
            onPressRide={openRide}
            refreshing={refreshing}
            onRefresh={onRefresh}
          />
        )}
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  safe: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  error: { textAlign: 'center', fontSize: 15, lineHeight: 22 },
});
