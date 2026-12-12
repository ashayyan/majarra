import { createContext, useCallback, useContext, useState } from 'react';

/**
 * P5-F1: which calendar the usage screen writes its dates in. Gregorian by default; Hijri is the
 * Umm al-Qura calendar. Kept on this device next to the theme (theme.ts), since only the screen
 * reads it: no settings page, a toggle on the usage screen itself.
 */
export type DayCalendar = 'gregory' | 'hijri';
export const CALENDAR_KEY = 'majarra.calendar';

/** Bad or unreadable storage falls back to Gregorian. */
export function readInitialCalendar(storage: Pick<Storage, 'getItem'>): DayCalendar {
  try {
    return storage.getItem(CALENDAR_KEY) === 'hijri' ? 'hijri' : 'gregory';
  } catch {
    return 'gregory';
  }
}

/** The saved calendar and a setter that saves it. */
export function useCalendarSetting(): [DayCalendar, (calendar: DayCalendar) => void] {
  const [calendar, setCalendar] = useState<DayCalendar>(() =>
    // Read localStorage inside the getter: touching the property itself can throw when storage is blocked.
    readInitialCalendar({ getItem: (key) => window.localStorage.getItem(key) }),
  );
  const save = useCallback((next: DayCalendar) => {
    setCalendar(next);
    try {
      window.localStorage.setItem(CALENDAR_KEY, next);
    } catch {
      // Storage can be unavailable; the choice still holds while the screen is open.
    }
  }, []);
  return [calendar, save];
}

export const CalendarContext = createContext<DayCalendar>('gregory');

/** The calendar the usage screen is writing dates in. */
export const useDayCalendar = (): DayCalendar => useContext(CalendarContext);
