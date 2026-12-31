import { useMemo, useState } from 'react';
import { Dimensions, View, type LayoutChangeEvent } from 'react-native';
import Svg, {
  Circle,
  Defs,
  Line,
  LinearGradient,
  Path,
  Rect,
  Stop,
  Text as SvgText,
} from 'react-native-svg';
import type { ForecastEntry, RideHistoryEntry } from '@line-magic/shared';
import type { Theme } from '../theme';
import { useTheme } from '../ThemeContext';
import type { WaitTimeTrend } from '../trend-calculator';
import { waitColor } from '../wait-format';
import { formatDateToChartAxis } from '../utils';

// SVG chart equivalents of the web app's Recharts panels (wait-time bar chart,
// trend area chart, forecast line chart), hand-rolled on react-native-svg so
// they run on native and in the Expo web preview without a charting dependency.

const GUTTER_LEFT = 36; // y-axis labels
const GUTTER_BOTTOM = 22; // x-axis labels
const PAD_TOP = 8;
const PAD_RIGHT = 8;

// Round a raw step up to a "nice" 5-multiple so gridline values read cleanly.
function niceStep(raw: number): number {
  return Math.max(5, Math.ceil(raw / 5) * 5);
}

interface Scale {
  yMin: number;
  yMax: number;
  ticks: number[];
}

function buildScale(minV: number, maxV: number): Scale {
  const lo = Math.min(0, minV);
  const hi = Math.max(10, maxV);
  const step = niceStep((hi - lo) / 4);
  const yMin = Math.floor(lo / step) * step;
  const yMax = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let v = yMin; v <= yMax; v += step) ticks.push(v);
  return { yMin, yMax, ticks };
}

// Pick ~4 x-label indices spread across n points.
function xLabelIndices(n: number): number[] {
  if (n <= 4) return Array.from({ length: n }, (_, i) => i);
  return [0, Math.round((n - 1) / 3), Math.round(((n - 1) * 2) / 3), n - 1];
}

// Measures its own width and renders the chart at the given aspect ratio.
// Seeds an estimated width from the window so the chart paints on the first
// render (screen padding ~16 + panel padding ~18 each side ≈ 68); onLayout then
// corrects it to the exact measured width.
function useChartLayout(aspect: number, minHeight: number) {
  const [width, setWidth] = useState(() => Math.max(0, Dimensions.get('window').width - 68));
  const height = Math.max(minHeight, width / aspect);
  const onLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (w > 0) setWidth(w);
  };
  return { width, height, onLayout };
}

function Frame({
  width,
  height,
  scale,
  labels,
  theme,
}: {
  width: number;
  height: number;
  scale: Scale;
  labels: { x: number; text: string }[];
  theme: Theme;
}) {
  const plotH = height - PAD_TOP - GUTTER_BOTTOM;
  const y = (v: number) => PAD_TOP + plotH * (1 - (v - scale.yMin) / (scale.yMax - scale.yMin));
  return (
    <>
      {scale.ticks.map((t) => (
        <Line key={t} x1={GUTTER_LEFT} y1={y(t)} x2={width - PAD_RIGHT} y2={y(t)} stroke={theme.grid} strokeWidth={1} />
      ))}
      {scale.ticks.map((t) => (
        <SvgText key={`l${t}`} x={GUTTER_LEFT - 8} y={y(t) + 4} fontSize={11} fill={theme.ink3} textAnchor="end">
          {t}
        </SvgText>
      ))}
      {labels.map((l, i) => (
        <SvgText
          key={i}
          x={l.x}
          y={height - 6}
          fontSize={11}
          fill={theme.ink3}
          textAnchor={i === 0 ? 'start' : i === labels.length - 1 ? 'end' : 'middle'}
        >
          {l.text}
        </SvgText>
      ))}
    </>
  );
}

/** "Wait time through the day" — bars colored by wait level. */
export function WaitTimeBarChart({ history }: { history: RideHistoryEntry[] }) {
  const { theme } = useTheme();
  const { width, height, onLayout } = useChartLayout(2.3, 220);

  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);

  const data = history ?? [];
  const values = data
    .filter((h) => h.waitTime !== null && h.waitTime !== undefined)
    .map((h) => h.waitTime as number);

  const scale = useMemo(() => buildScale(0, values.length ? Math.max(...values) : 10), [values]);

  if (data.length === 0) return null;

  const plotW = width - GUTTER_LEFT - PAD_RIGHT;
  const plotH = height - PAD_TOP - GUTTER_BOTTOM;
  const n = data.length;
  const slot = plotW / n;
  const barW = Math.min(26, Math.max(2, slot * 0.65));
  const y = (v: number) => PAD_TOP + plotH * (1 - (v - scale.yMin) / (scale.yMax - scale.yMin));

  const labels = xLabelIndices(n).map((i) => ({
    x: GUTTER_LEFT + slot * i + slot / 2,
    text: formatDateToChartAxis(new Date(data[i].snapshotTime)),
  }));

  return (
    <View onLayout={onLayout} style={{ width: '100%' }}>
      {width > 0 && (
        <Svg width={width} height={height}>
          <Frame width={width} height={height} scale={scale} labels={labels} theme={theme} />
          {data.map((h, i) => {
            if (h.waitTime === null || h.waitTime === undefined) return null;
            const top = y(h.waitTime);
            const barH = Math.max(0, y(0) - top);
            if (barH <= 0) return null;
            return (
              <Rect
                key={i}
                x={GUTTER_LEFT + slot * i + (slot - barW) / 2}
                y={top}
                width={barW}
                height={barH}
                rx={Math.min(3, barW / 2)}
                fill={waitColor(h.waitTime, theme)}
              />
            );
          })}

          {/* Interactive selection line & tooltip */}
          {selectedIndex !== null && data[selectedIndex] && data[selectedIndex].waitTime !== null && data[selectedIndex].waitTime !== undefined && (() => {
            const h = data[selectedIndex];
            const barX = GUTTER_LEFT + slot * selectedIndex + slot / 2;
            const barY = y(h.waitTime!);
            const timeStr = formatDateToChartAxis(new Date(h.snapshotTime));
            const tooltipLeft = barX > width / 2;

            return (
              <>
                <Line
                  x1={barX}
                  y1={PAD_TOP}
                  x2={barX}
                  y2={y(0)}
                  stroke={theme.gold}
                  strokeWidth={1.5}
                  strokeDasharray="4 4"
                />
                <Circle
                  cx={barX}
                  cy={barY}
                  r={4.5}
                  fill={theme.gold}
                />
                <SvgText
                  x={tooltipLeft ? barX - 8 : barX + 8}
                  y={Math.max(PAD_TOP + 12, barY - 12)}
                  fontSize={12}
                  fontWeight="bold"
                  fill={theme.gold}
                  textAnchor={tooltipLeft ? 'end' : 'start'}
                >
                  {`${h.waitTime}m (${timeStr})`}
                </SvgText>
              </>
            );
          })()}

          {/* Invisible interactive vertical hit-boxes */}
          {data.map((h, i) => {
            const slotX = GUTTER_LEFT + slot * i;
            return (
              <Rect
                key={`hit-${i}`}
                x={slotX}
                y={PAD_TOP}
                width={slot}
                height={plotH}
                fill="transparent"
                onPress={() => {
                  if (h.waitTime !== null && h.waitTime !== undefined) {
                    setSelectedIndex(selectedIndex === i ? null : i);
                  }
                }}
              />
            );
          })}
        </Svg>
      )}
    </View>
  );
}

/** "How the line is moving" — minute-over-minute delta as a gold line + area. */
export function TrendAreaChart({ trends }: { trends: WaitTimeTrend[] }) {
  const { theme } = useTheme();
  const { width, height, onLayout } = useChartLayout(3, 180);

  const data = trends ?? [];
  const values = data.map((t) => t.trend);
  const scale = useMemo(
    () => buildScale(values.length ? Math.min(...values) : 0, values.length ? Math.max(...values) : 10),
    [values],
  );

  if (data.length < 2) return null;

  const plotW = width - GUTTER_LEFT - PAD_RIGHT;
  const plotH = height - PAD_TOP - GUTTER_BOTTOM;
  const n = data.length;
  const x = (i: number) => GUTTER_LEFT + (plotW * i) / (n - 1);
  const y = (v: number) => PAD_TOP + plotH * (1 - (v - scale.yMin) / (scale.yMax - scale.yMin));

  let line = `M${x(0).toFixed(1)} ${y(data[0].trend).toFixed(1)}`;
  for (let i = 1; i < n; i++) line += ` L${x(i).toFixed(1)} ${y(data[i].trend).toFixed(1)}`;
  const area = `${line} L${x(n - 1).toFixed(1)} ${y(0).toFixed(1)} L${x(0).toFixed(1)} ${y(0).toFixed(1)} Z`;

  const labels = xLabelIndices(n).map((i) => ({
    x: x(i),
    text: formatDateToChartAxis(new Date(data[i].endTime)),
  }));

  return (
    <View onLayout={onLayout} style={{ width: '100%' }}>
      {width > 0 && (
        <Svg width={width} height={height}>
          <Defs>
            <LinearGradient id="goldTrend" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={theme.gold} stopOpacity={0.34} />
              <Stop offset="1" stopColor={theme.gold} stopOpacity={0} />
            </LinearGradient>
          </Defs>
          <Frame width={width} height={height} scale={scale} labels={labels} theme={theme} />
          <Line
            x1={GUTTER_LEFT}
            y1={y(0)}
            x2={width - PAD_RIGHT}
            y2={y(0)}
            stroke={theme.line}
            strokeWidth={1}
            strokeDasharray="4 7"
          />
          <Path d={area} fill="url(#goldTrend)" />
          <Path d={line} fill="none" stroke={theme.gold} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      )}
    </View>
  );
}

/** "Predicted wait ahead" — model forecast line with dots. */
export function ForecastLineChart({ forecast }: { forecast: ForecastEntry[] }) {
  const { theme } = useTheme();
  const { width, height, onLayout } = useChartLayout(3, 180);

  const data = forecast ?? [];
  const values = data.map((f) => f.waitTime);
  const scale = useMemo(() => buildScale(0, values.length ? Math.max(...values) : 10), [values]);

  if (data.length < 2) return null;

  const plotW = width - GUTTER_LEFT - PAD_RIGHT;
  const plotH = height - PAD_TOP - GUTTER_BOTTOM;
  const n = data.length;
  const x = (i: number) => GUTTER_LEFT + (plotW * i) / (n - 1);
  const y = (v: number) => PAD_TOP + plotH * (1 - (v - scale.yMin) / (scale.yMax - scale.yMin));

  let line = `M${x(0).toFixed(1)} ${y(data[0].waitTime).toFixed(1)}`;
  for (let i = 1; i < n; i++) line += ` L${x(i).toFixed(1)} ${y(data[i].waitTime).toFixed(1)}`;

  const labels = xLabelIndices(n).map((i) => ({
    x: x(i),
    text: formatDateToChartAxis(new Date(data[i].time)),
  }));

  return (
    <View onLayout={onLayout} style={{ width: '100%' }}>
      {width > 0 && (
        <Svg width={width} height={height}>
          <Frame width={width} height={height} scale={scale} labels={labels} theme={theme} />
          <Path d={line} fill="none" stroke={theme.gold} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
          {data.map((f, i) => (
            <Circle key={i} cx={x(i)} cy={y(f.waitTime)} r={3} fill={theme.gold} />
          ))}
        </Svg>
      )}
    </View>
  );
}
