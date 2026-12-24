import { useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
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

/**
 * Days as columns, oldest first, today last. The whole chart is one tab stop: the arrows, Home and
 * End walk the days, and the day under the pointer or the focus shows its numbers. Where a day can
 * be picked, Enter or a click picks it.
 */
export function DayChart({ title, days, max, axis, takeaway, selected, onSelect, children }: DayChartProps) {
  const t = useT();
  const calendar = useDayCalendar();
  const takeawayId = useId();
  const still = useReducedMotion();
  const cells = useRef<(HTMLElement | null)[]>([]);
  const last = days.length - 1;
  const [walked, setWalked] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const indexOf = (day: string | null | undefined) => (day == null ? -1 : days.findIndex((d) => d.day === day));
  const stop = [indexOf(walked), indexOf(selected), last].find((i) => i >= 0) ?? 0;
  const step = labelStep(days.length);

  const onKeyDown = (e: KeyboardEvent) => {
    const at = cells.current.findIndex((el) => el === document.activeElement);
    const to: Record<string, number> = { ArrowRight: Math.min(last, at + 1), ArrowLeft: Math.max(0, at - 1), Home: 0, End: last };
    const next = to[e.key];
    if (at < 0 || next === undefined) return;
    e.preventDefault();
    cells.current[next]?.focus();
  };

  return (
    <figure className="day-chart" aria-label={title} aria-describedby={takeawayId}>
      <div className="day-chart-plot" data-motion={still ? 'still' : 'live'}>
        <div className="day-chart-scale" aria-hidden="true">
          <span>{axis(max)}</span>
          <span>{axis(0)}</span>
        </div>
        <div
          role="group"
          aria-label={title}
          className="day-chart-days"
          style={{ '--days': days.length } as CSSProperties}
          onKeyDown={onKeyDown}
          onPointerLeave={() => setOver(null)}
        >
          {days.map((d, i) => {
            const said = `${i === last ? `${t('kpiToday')}, ` : ''}${d.name}: ${d.facts.map((f) => `${f.label} ${f.value}`).join(', ')}`;
            const sum = d.parts.reduce((s, p) => s + p.value, 0);
            const shared = {
              ref: (el: HTMLElement | null) => {
                cells.current[i] = el;
              },
              className: 'day-chart-day',
              'aria-label': said,
              'data-day': d.day,
              'data-shown': over === d.day ? 'true' : undefined,
              tabIndex: i === stop ? 0 : -1,
              onFocus: () => setWalked(d.day),
              onPointerEnter: () => setOver(d.day),
            };
            const inside = (
              <>
                <span className="day-chart-slot" aria-hidden="true">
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
                <span className="day-chart-tip" aria-hidden="true" data-side={i < days.length / 2 ? 'start' : 'end'}>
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
                  <span className="day-chart-label" aria-hidden="true">
                    {i === last ? t('kpiToday') : formatDayShort(d.day, calendar)}
                  </span>
                )}
              </>
            );
            return onSelect ? (
              <button key={d.day} type="button" {...shared} aria-pressed={d.day === selected} onClick={() => onSelect(d.day)}>
                {inside}
              </button>
            ) : (
              <span key={d.day} role="img" {...shared}>
                {inside}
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
