import type { LatencySeriesResponse, MonitorStatus } from '@bayview/shared';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatLatency, formatLogTime } from '../lib/format.js';
import { MONITOR_STATUS } from './StatusBadge.js';

const markerColor = (to: MonitorStatus) =>
  to === 'DOWN' ? 'var(--r-bar)' : to === 'UP' ? 'var(--g-bar)' : 'var(--nd)';

interface ChartPoint {
  t: number;
  latency: number | null;
  checks: number;
  failures: number;
}

/**
 * Average latency per bucket (US-06), with a dashed vertical line at every status change.
 * Buckets where every check failed have no latency and show as gaps. The chart is
 * decorative for screen readers: the same numbers are in the table below it.
 */
export function LatencyChart({ series }: { series: LatencySeriesResponse }) {
  const data: ChartPoint[] = series.points.map((p) => ({
    t: Date.parse(p.at),
    latency: p.avgLatencyMs,
    checks: p.checks,
    failures: p.failures,
  }));
  const events = series.events.map((e) => ({ ...e, t: Date.parse(e.at) }));
  const times = [...data.map((d) => d.t), ...events.map((e) => e.t)];

  if (times.length === 0) {
    return <p className="muted py-10 text-center">No checks in this period yet.</p>;
  }
  const domain: [number, number] = [Math.min(...times), Math.max(...times)];
  const tick = (t: number) =>
    formatLogTime(new Date(t).toISOString()).replace(/:\d\d (AM|PM)$/, ' $1');

  return (
    <div aria-hidden="true" style={{ width: '100%', height: 240 }}>
      <ResponsiveContainer>
        {/* Hidden from assistive tech: the same numbers are under "View as table". */}
        <LineChart
          data={data}
          margin={{ top: 8, right: 12, bottom: 0, left: 0 }}
          accessibilityLayer={false}
        >
          <CartesianGrid stroke="var(--bd)" vertical={false} />
          <XAxis
            dataKey="t"
            type="number"
            scale="time"
            domain={domain}
            tickFormatter={tick}
            stroke="var(--tx3)"
            fontSize={11}
            minTickGap={40}
          />
          <YAxis
            stroke="var(--tx3)"
            fontSize={11}
            width={56}
            tickFormatter={(v: number) => formatLatency(v)}
          />
          <Tooltip
            labelFormatter={(t) => formatLogTime(new Date(Number(t)).toISOString())}
            formatter={(value, _name, item) => {
              const p = item.payload as ChartPoint;
              const failed = p.failures > 0 ? ` · ${p.failures} failed` : '';
              return [
                `${formatLatency(Number(value))} avg · ${p.checks} checks${failed}`,
                'Latency',
              ];
            }}
            contentStyle={{ background: 'var(--sf)', border: '1px solid var(--bd)', fontSize: 12 }}
          />
          {events.map((e) => (
            <ReferenceLine
              key={`${e.at}-${e.to}`}
              x={e.t}
              stroke={markerColor(e.to)}
              strokeDasharray="4 3"
              label={{
                value: MONITOR_STATUS[e.to].label,
                position: 'top',
                fontSize: 10,
                fill: markerColor(e.to),
              }}
            />
          ))}
          <Line
            type="monotone"
            dataKey="latency"
            stroke="var(--ac)"
            strokeWidth={1.75}
            dot={false}
            connectNulls={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
