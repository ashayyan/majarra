import { useId, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { motionStyle, useReducedMotion } from '../motion/reducedMotion';
import { formatDayShort } from './format';
import { useDayCalendar } from './calendar';
import { useT } from '../i18n';

/** One part of a day's column: `color` is one of the six chart tokens. */
export interface DayPart {
  key: string;
  value: number;
  color: number;
}

export interface ChartDay {
  /** Local day, YYYY-MM-DD. */
  day: string;
  /** Bottom to top; a day with nothing has none. */
  parts: readonly DayPart[];
  /** The day in words, for a screen reader and the tooltip's first line. */
  name: string;
  /** The day's numbers, as the tooltip lists them. */
  facts: readonly { key: string; label: string; value: string; color?: number }[];
}

interface DayChartProps {
  title: string;
  days: readonly ChartDay[];
  /** The value at the top of the scale. */
  max: number;
  axis: (value: number) => string;
  /** The chart in a sentence or two; it is also the chart's description. */
  takeaway: string;
  /** Without it the days are for reading only. */
  selected?: string;
  onSelect?: (day: string) => void;
  /** Under the takeaway: the same numbers as a table. */
  children?: ReactNode;
}

/** Days between two labels under the chart, so they never run into each other at 360 px. */
function labelStep(count: number): number {
  if (count <= 7) return 1;
  if (count <= 14) return 3;
  return count <= 31 ? 7 : 21;
}

/** What Page up and Page down move by. */
const WEEK = 7;

/**
 * Days as columns, oldest first, today last. The plot is one control, a slider over the days, so a
 * thin column is never a target of its own: the arrows walk the days, Page up and Page down a week,
 * Home and End go to the ends, and a click lands on the day under it. The day under the pointer or
 * the focus shows its numbers. Where a day can be picked, walking to it picks it.
 */
export function DayChart({ title, days, max, axis, takeaway, selected, onSelect, children }: DayChartProps) {
  const t = useT();
  const calendar = useDayCalendar();
  const takeawayId = useId();
  const still = useReducedMotion();
  const last = days.length - 1;
  const [walked, setWalked] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const indexOf = (day: string | null | undefined) => (day == null ? -1 : days.findIndex((d) => d.day === day));
  const at = [indexOf(onSelect ? selected : walked), last].find((i) => i >= 0) ?? 0;
  const step = labelStep(days.length);
  const words = (i: number) => {
    const d = days[i];
    return d ? `${i === last ? `${t('kpiToday')}, ` : ''}${d.name}: ${d.facts.map((f) => `${f.label} ${f.value}`).join(', ')}` : '';
  };

  const go = (i: number) => {
    const day = days[i]?.day;
    if (day === undefined) return;
    if (onSelect) onSelect(day);
    else setWalked(day);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const to: Readonly<Record<string, number>> = {
      ArrowRight: at + 1,
      ArrowUp: at + 1,
      ArrowLeft: at - 1,
      ArrowDown: at - 1,
      PageUp: at + WEEK,
      PageDown: at - WEEK,
      Home: 0,
      End: last,
    };
    const next = to[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setOver(null);
    go(Math.min(last, Math.max(0, next)));
  };

  return (
    <figure className="day-chart" aria-label={title} aria-describedby={takeawayId}>
      <div className="day-chart-plot" data-motion={still ? 'still' : 'live'}>
        <div className="day-chart-scale" aria-hidden="true">
          <span>{axis(max)}</span>
          <span>{axis(0)}</span>
        </div>
        <div
          role="slider"
          tabIndex={0}
          aria-label={title}
          aria-valuemin={1}
          aria-valuemax={days.length}
          aria-valuenow={at + 1}
          aria-valuetext={words(at)}
          className="day-chart-days"
          style={{ '--days': days.length } as CSSProperties}
          onKeyDown={onKeyDown}
          onPointerLeave={() => setOver(null)}
        >
          {days.map((d, i) => {
            const sum = d.parts.reduce((s, p) => s + p.value, 0);
            return (
              <span
                key={d.day}
                className="day-chart-day"
                data-day={d.day}
                data-at={i === at || undefined}
                data-picked={(onSelect !== undefined && i === at) || undefined}
                data-shown={over === d.day || undefined}
                onPointerEnter={() => setOver(d.day)}
                onClick={() => go(i)}
              >
                <span className="day-chart-slot">
                  {sum > 0 && max > 0 && (
                    <span className="day-chart-bar" style={{ '--h': Math.min(1, sum / max), ...motionStyle(still) } as CSSProperties}>
                      {d.parts
                        .filter((p) => p.value > 0)
                        .map((p) => (
                          <span key={p.key} data-c={p.color} style={{ flexGrow: p.value / sum }} />
                        ))}
                    </span>
                  )}
                </span>
                <span className="day-chart-tip" data-side={i < days.length / 2 ? 'start' : 'end'}>
                  <span className="day-chart-tip-day">{d.name}</span>
                  {d.facts.map((f) => (
                    <span key={f.key} className="day-chart-tip-row">
                      <span>
                        {f.color !== undefined && <span className="chart-key" data-c={f.color} />}
                        {f.label}
                      </span>
                      <span>{f.value}</span>
                    </span>
                  ))}
                </span>
                {(last - i) % step === 0 && (
                  <span className="day-chart-label">{i === last ? t('kpiToday') : formatDayShort(d.day, calendar)}</span>
                )}
              </span>
            );
          })}
        </div>
      </div>
      <figcaption id={takeawayId} className="day-chart-takeaway">
        {takeaway}
      </figcaption>
      {children}
    </figure>
  );
}
