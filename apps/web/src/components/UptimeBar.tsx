import type { PublicUptimeDay, UptimeLevel } from '@bayview/shared';
import { useRef, useState, type KeyboardEvent } from 'react';
import { formatShortDay, formatUptimeFixed } from '../lib/format.js';

// The uptime bar on the public status page (US-16): one segment per day, oldest first.
// Accessible as the design specifies: the bar is a group with a text summary; one segment
// is in the tab order at a time (today, to start), the arrow keys move between days, and
// each segment's text ("Sep 17 · 99.96% uptime") is both its accessible name and the
// tooltip shown on hover or keyboard focus. Colour is never the only signal: the text
// always gives the number, and "no data" days are outlines.

const LEVEL_CLASS: Record<UptimeLevel, string> = {
  ok: 's-g',
  degraded: 's-a',
  down: 's-r',
  none: 's-n',
};

/** Share of segments at each end whose tooltip is pinned to the edge instead of centred. */
const EDGE = 0.12;

function dayText(d: PublicUptimeDay): string {
  return `${formatShortDay(d.day)} · ${d.uptime === null ? 'No data' : `${formatUptimeFixed(d.uptime)} uptime`}`;
}

export interface UptimeBarProps {
  /** Service name, for the bar's text summary. */
  name: string;
  /** The days to draw, oldest first; the last one is today. */
  days: PublicUptimeDay[];
  /** Uptime over those days; null if none had data. */
  uptime: number | null;
}

export function UptimeBar({ name, days, uptime }: UptimeBarProps) {
  const [active, setActive] = useState(days.length - 1);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const outageDays = days.filter((d) => d.level === 'degraded' || d.level === 'down').length;
  const span = `${days.length}-day uptime`;
  const summary =
    uptime === null
      ? `${name} ${span}: no data yet.`
      : `${name} ${span} ${formatUptimeFixed(uptime)}, ${outageDays} ${outageDays === 1 ? 'day' : 'days'} with outages. Use arrow keys to move between days.`;
  // Keep the roving index valid if the number of days changes (phone ↔ desktop).
  const current = Math.min(active, days.length - 1);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const moves: Record<string, number> = {
      ArrowLeft: current - 1,
      ArrowRight: current + 1,
      Home: 0,
      End: days.length - 1,
    };
    const next = moves[e.key];
    if (next === undefined) return;
    e.preventDefault();
    const clamped = Math.max(0, Math.min(days.length - 1, next));
    setActive(clamped);
    refs.current[clamped]?.focus();
  }

  return (
    <>
      <div className="bar" role="group" aria-label={summary} onKeyDown={onKeyDown}>
        {days.map((d, i) => {
          const text = dayText(d);
          const edge =
            i < days.length * EDGE ? ' tip-l' : i >= days.length * (1 - EDGE) ? ' tip-r' : '';
          return (
            <button
              key={d.day}
              ref={(el) => {
                refs.current[i] = el;
              }}
              type="button"
              tabIndex={i === current ? 0 : -1}
              className={`seg ${LEVEL_CLASS[d.level]}${edge}`}
              data-tip={text}
              aria-label={text}
              onFocus={() => setActive(i)}
            />
          );
        })}
      </div>
      <div className="legend" aria-hidden="true">
        <span>{days.length} days ago</span>
        <strong>{uptime === null ? 'No data yet' : `${formatUptimeFixed(uptime)} uptime`}</strong>
        <span>Today</span>
      </div>
    </>
  );
}
