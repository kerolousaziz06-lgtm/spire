// ============================================================
// dates.ts — calendar dates for data freshness (CALCULATION_SPEC §8.3).
//
// Every date the data carries (a price observation, a reporting-period
// end, the day a dataset was generated) is a calendar date, "YYYY-MM-DD",
// with no time and no time zone. `new Date("2026-12-07")` reads that as
// midnight UTC, which is still 6 December in New York, so a date shown or
// compared through Date can move by a day. Here a date stays a date:
// parsed by hand, compared as a count of days, and "today" is the user's
// own calendar date.
//
// Four different dates, never substituted for one another:
//   price observation   when the price was observed (meta.price.asOf)
//   period end          what a financial figure covers (meta.asOf.<field>)
//   dataset generated   when the export ran (screener.json "generated")
//   today               the reader's date, at the moment of reading
// Before Phase 3C the price age was computed at export and stored, so it
// read 0 days however old the file was (audit finding D2).
// ============================================================

export type CalendarDate = { y: number; m: number; d: number };

/** A price observed more than this many days ago is shown as stale. */
export const PRICE_STALE_DAYS = 7;

/** Strict "YYYY-MM-DD" with a real calendar day; anything else is null. */
export function parseIsoDate(s: unknown): CalendarDate | null {
  if (typeof s !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  if (mo < 1 || mo > 12 || d < 1) return null;
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return d > last ? null : { y, m: mo, d };
}

/** The user's calendar date (local time zone), not the UTC date. */
export function localToday(now: Date = new Date()): CalendarDate {
  return { y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() };
}

export function isoOf(c: CalendarDate): string {
  return `${String(c.y).padStart(4, '0')}-${String(c.m).padStart(2, '0')}-${String(c.d).padStart(2, '0')}`;
}

/** Whole calendar days from `a` to `b` (positive when b is later). */
export function daysBetween(a: CalendarDate, b: CalendarDate): number {
  return Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86_400_000);
}

export type DateAge =
  | { kind: 'ok'; days: number; stale: boolean }
  | { kind: 'future'; days: number }
  | { kind: 'missing' }
  | { kind: 'invalid' };

/** How old an observation dated `asOf` is on `today`. */
export function ageOf(asOf: unknown, today: CalendarDate, staleAfter = PRICE_STALE_DAYS): DateAge {
  if (asOf === null || asOf === undefined || asOf === '') return { kind: 'missing' };
  const d = parseIsoDate(asOf);
  if (!d) return { kind: 'invalid' };
  const days = daysBetween(d, today);
  if (days < 0) return { kind: 'future', days: -days };
  return { kind: 'ok', days, stale: days > staleAfter };
}

/** "today", "1 day old", "13 days old". */
export function describeAge(days: number): string {
  return days === 0 ? 'today' : days === 1 ? '1 day old' : `${days} days old`;
}
