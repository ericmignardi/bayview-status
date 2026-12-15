import { formatLatency } from '../lib/format.js';

interface SparklineProps {
  /** Oldest first; null = no successful checks in that slot (drawn as a gap). */
  points: readonly (number | null)[];
  /** What the line covers, for the accessible label, e.g. "last 24 h". */
  span: string;
  width?: number;
  height?: number;
}

/**
 * A tiny latency line for table rows (design: dashboard "Last hour" column). Gaps break
 * the line instead of dropping to zero. Screen readers get a one-sentence summary.
 */
export function Sparkline({ points, span, width = 96, height = 24 }: SparklineProps) {
  const values = points.filter((p): p is number => p !== null);
  if (values.length === 0) {
    return (
      <span className="muted" style={{ fontSize: 12 }}>
        No data
      </span>
    );
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pad = 2;
  const stepX = points.length > 1 ? (width - pad * 2) / (points.length - 1) : 0;
  const y = (v: number) =>
    max === min ? height / 2 : pad + (1 - (v - min) / (max - min)) * (height - pad * 2);

  // One path, with "M" (move) after every gap so missing hours aren't joined up.
  let d = '';
  let penDown = false;
  points.forEach((p, i) => {
    if (p === null) {
      penDown = false;
      return;
    }
    d += `${penDown ? 'L' : 'M'}${(pad + i * stepX).toFixed(1)},${y(p).toFixed(1)}`;
    penDown = true;
  });
  const last = [...points].reverse().findIndex((p) => p !== null);
  const lastIndex = points.length - 1 - last;
  const lastValue = points[lastIndex];

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`Latency, ${span}: ${formatLatency(min)} to ${formatLatency(max)}`}
    >
      <path d={d} fill="none" stroke="var(--ac)" strokeWidth="1.5" strokeLinejoin="round" />
      {typeof lastValue === 'number' && (
        <circle cx={pad + lastIndex * stepX} cy={y(lastValue)} r="2" fill="var(--ac)" />
      )}
    </svg>
  );
}
