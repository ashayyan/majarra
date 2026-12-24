/**
 * One way to write a time of day in the whole app: 24-hour or with AM and PM, as this computer
 * writes it. The digits and the words stay English whatever language the computer is in.
 */
export type HourCycle = 'h12' | 'h23';

/** How this computer writes a time. */
export function systemHourCycle(locale?: string): HourCycle {
  try {
    const cycle = new Intl.DateTimeFormat(locale, { hour: 'numeric' }).resolvedOptions().hourCycle;
    return cycle === 'h12' || cycle === 'h11' ? 'h12' : 'h23';
  } catch {
    return 'h23';
  }
}

const SYSTEM = systemHourCycle();

/** 19 and 30 as this computer writes them: "7:30 PM" or "19:30". */
export function clockWords(hour: number, minute: number, cycle: HourCycle = SYSTEM): string {
  const minutes = String(minute).padStart(2, '0');
  if (cycle === 'h23') return `${String(hour)}:${minutes}`;
  return `${String(hour % 12 === 0 ? 12 : hour % 12)}:${minutes} ${hour < 12 ? 'AM' : 'PM'}`;
}

/** The time of day of an instant, on this computer's own clock. */
export function clockTime(at: number, cycle: HourCycle = SYSTEM): string {
  const d = new Date(at);
  return clockWords(d.getHours(), d.getMinutes(), cycle);
}

const TWELVE = /\b(1[0-2]|[1-9]):([0-5]\d) (AM|PM)\b/g;

/** A sentence from main, which writes its times with AM and PM, with each one as this computer writes it. */
export function withClock(sentence: string, cycle: HourCycle = SYSTEM): string {
  if (cycle === 'h12') return sentence;
  return sentence.replace(TWELVE, (_, h: string, m: string, half: string) => clockWords((Number(h) % 12) + (half === 'PM' ? 12 : 0), Number(m), cycle));
}
