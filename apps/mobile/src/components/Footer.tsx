import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { Theme } from '../theme';
import { useTheme } from '../ThemeContext';
import { StarIcon } from './icons';

// Footer disclaimer — matches the web verbatim: Line Magic is intentionally a
// fictional park experience, not affiliated with any real theme park.
export function Footer() {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);

  return (
    <View style={styles.footer}>
      <View style={styles.row}>
        <StarIcon size={13} color={theme.gold} />
        <Text style={styles.text}>
          Line Magic · Live theme-park ride wait times — a fictional park experience. Not affiliated
          with any real theme park.
        </Text>
      </View>
    </View>
  );
}

const makeStyles = (theme: Theme) =>
  StyleSheet.create({
    footer: {
      paddingHorizontal: 20,
      paddingTop: 24,
      paddingBottom: 32,
      borderTopWidth: 1,
      borderTopColor: theme.line2,
    },
    row: { flexDirection: 'row', alignItems: 'flex-start', gap: 7, justifyContent: 'center' },
    text: { color: theme.ink3, fontSize: 12.5, lineHeight: 18, flexShrink: 1, textAlign: 'center' },
  });
