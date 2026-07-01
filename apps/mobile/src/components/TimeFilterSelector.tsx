import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { goldGradient, type Theme } from '../theme';
import { useTheme } from '../ThemeContext';

// Ported from the web's TimeFilterSelector — segmented range control for the
// detail-screen history charts.
export type TimeFilter =
  | 'full-day'
  | 'last-8-hours'
  | 'last-4-hours'
  | 'last-2-hours'
  | 'last-hour'
  | 'last-30-mins';

const OPTIONS: { value: TimeFilter; label: string }[] = [
  { value: 'last-30-mins', label: '30M' },
  { value: 'last-hour', label: '1H' },
  { value: 'last-2-hours', label: '2H' },
  { value: 'last-4-hours', label: '4H' },
  { value: 'last-8-hours', label: '8H' },
  { value: 'full-day', label: 'Full Day' },
];

export function TimeFilterSelector({
  value,
  onValueChange,
}: {
  value: TimeFilter;
  onValueChange: (value: TimeFilter) => void;
}) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);

  return (
    <View style={styles.bar}>
      {OPTIONS.map((option) => {
        const active = value === option.value;
        return (
          <Pressable key={option.value} onPress={() => onValueChange(option.value)} style={styles.segWrap}>
            {active ? (
              <LinearGradient colors={goldGradient(theme)} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={styles.seg}>
                <Text style={styles.segTextActive}>{option.label}</Text>
              </LinearGradient>
            ) : (
              <View style={styles.seg}>
                <Text style={styles.segText}>{option.label}</Text>
              </View>
            )}
          </Pressable>
        );
      })}
    </View>
  );
}

const makeStyles = (theme: Theme) =>
  StyleSheet.create({
    bar: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 4,
      backgroundColor: theme.card2,
      borderWidth: 1,
      borderColor: theme.line2,
      borderRadius: 13,
      padding: 4,
      alignSelf: 'flex-start',
    },
    segWrap: {},
    seg: {
      paddingVertical: 8,
      paddingHorizontal: 14,
      borderRadius: 9,
      alignItems: 'center',
      justifyContent: 'center',
    },
    segText: { color: theme.ink2, fontWeight: '700', fontSize: 13.5 },
    segTextActive: { color: '#1a1330', fontWeight: '700', fontSize: 13.5 },
  });
