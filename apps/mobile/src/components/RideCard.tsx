import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { serifFamily, type Theme } from '../theme';
import { useTheme } from '../ThemeContext';
import type { RideVM } from '../ride-list';
import { measuredMeta, sparkPath, statusMeta, trendInfo, waitColor, waitLabel } from '../wait-format';
import { HeartIcon, TrendArrowIcon } from './icons';

// A ride card in the Line Magic mobile viewer. Mirrors the web RideCard: park
// hue stripe + pill, favorite heart, serif name, big posted wait colored by
// threshold, status pill, sparkline, trend row — plus a crowdsourced "actual"
// row when measured data exists for the ride.
export function RideCard({
  ride,
  isFav,
  onToggleFav,
  onPress,
}: {
  ride: RideVM;
  isFav: boolean;
  onToggleFav: (id: string) => void;
  onPress?: (id: string) => void;
}) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);

  const status = statusMeta(ride.status, ride.waitTime, theme);
  const showWait = status.isOpen && ride.waitTime !== null;
  const color = waitColor(showWait ? ride.waitTime : null, theme);
  const spark = showWait ? sparkPath(ride.history) : '';
  const trend = showWait ? trendInfo(ride.history, theme) : null;
  const measured = measuredMeta(ride.waitTime, ride.measuredWait, theme);

  return (
    <Pressable style={styles.card} onPress={() => onPress?.(ride.id)}>
      <View style={[styles.stripe, { backgroundColor: ride.hue }]} />

      <View style={styles.topRow}>
        <View style={styles.parkPill}>
          <View style={[styles.dot, { backgroundColor: ride.hue }]} />
          <Text style={styles.parkLabel} numberOfLines={1}>
            {ride.parkLabel}
          </Text>
        </View>
        <Pressable
          onPress={() => onToggleFav(ride.id)}
          hitSlop={8}
          style={styles.favButton}
          accessibilityLabel={isFav ? 'Remove favorite' : 'Save favorite'}
        >
          <HeartIcon size={16} filled={isFav} accent={theme.gold} outline={theme.ink3} />
        </Pressable>
      </View>

      <Text style={styles.name} numberOfLines={2}>
        {ride.name}
      </Text>

      <View style={styles.waitRow}>
        <View style={styles.waitValue}>
          <Text style={[styles.waitNumber, { color }]}>{waitLabel(ride.status, ride.waitTime)}</Text>
          {showWait && <Text style={styles.waitUnit}>min</Text>}
        </View>
        <View style={styles.rightCol}>
          <View style={[styles.statusPill, { backgroundColor: status.bg }]}>
            <View style={[styles.statusDot, { backgroundColor: status.color }]} />
            <Text style={[styles.statusText, { color: status.color }]}>{status.label}</Text>
          </View>
          {spark !== '' && (
            <Svg viewBox="0 0 120 34" width={96} height={28}>
              <Path
                d={spark}
                fill="none"
                stroke={color}
                strokeWidth={2.4}
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity={0.9}
              />
            </Svg>
          )}
        </View>
      </View>

      {trend && (
        <View style={styles.trendRow}>
          <TrendArrowIcon size={13} color={trend.color} rot={trend.rot} />
          <Text style={[styles.trendText, { color: trend.color }]}>{trend.label}</Text>
        </View>
      )}

      {measured && (
        <View style={styles.measuredRow}>
          <Text style={styles.measuredValue}>Actual {measured.value}m</Text>
          <View style={styles.measuredDivider} />
          <Text style={[styles.measuredLabel, { color: measured.color }]}>{measured.label}</Text>
        </View>
      )}
    </Pressable>
  );
}

const makeStyles = (theme: Theme) =>
  StyleSheet.create({
  card: {
    backgroundColor: theme.card,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: theme.line,
    paddingVertical: 16,
    paddingHorizontal: 18,
    paddingLeft: 21,
    marginBottom: 12,
    overflow: 'hidden',
    shadowColor: '#3c5aa0',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.1,
    shadowRadius: 20,
    elevation: 2,
  },
  stripe: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 3 },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  parkPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 999,
    backgroundColor: theme.card2,
    borderWidth: 1,
    borderColor: theme.line2,
    flexShrink: 1,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  parkLabel: { fontSize: 12, fontWeight: '700', color: theme.ink2, flexShrink: 1 },
  favButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    borderColor: theme.line2,
    backgroundColor: theme.card2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: {
    fontFamily: serifFamily,
    fontSize: 23,
    fontWeight: '700',
    lineHeight: 26,
    color: theme.ink,
    marginTop: 13,
  },
  waitRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: 10,
    marginTop: 14,
  },
  waitValue: { flexDirection: 'row', alignItems: 'baseline', gap: 5 },
  waitNumber: { fontSize: 38, fontWeight: '800', lineHeight: 40, fontVariant: ['tabular-nums'] },
  waitUnit: { fontSize: 13, fontWeight: '600', color: theme.ink3 },
  rightCol: { alignItems: 'flex-end', gap: 7 },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 999,
  },
  statusDot: { width: 6, height: 6, borderRadius: 3 },
  statusText: { fontSize: 12, fontWeight: '700' },
  trendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 12,
    paddingTop: 11,
    borderTopWidth: 1,
    borderTopColor: theme.line2,
  },
  trendText: { fontSize: 12.5, fontWeight: '600' },
  measuredRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    marginTop: 11,
    paddingTop: 11,
    borderTopWidth: 1,
    borderTopColor: theme.line2,
  },
  measuredValue: { fontSize: 13, fontWeight: '700', color: theme.ink2, fontVariant: ['tabular-nums'] },
  measuredDivider: { width: 3, height: 3, borderRadius: 2, backgroundColor: theme.ink3 },
  measuredLabel: { fontSize: 12.5, fontWeight: '600' },
  });
