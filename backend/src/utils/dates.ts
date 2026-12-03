/**
 * Calendar helpers in a company timezone. All attendance days are local calendar days
 * in the company's IANA timezone; instants are stored in UTC.
 */

const partsCache = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string) {
  let f = partsCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    partsCache.set(tz, f);
  }
  return f;
}

function parts(d: Date, tz: string) {
  const out: Record<string, string> = {};
  for (const p of formatter(tz).formatToParts(d)) out[p.type] = p.value;
  return out as { year: string; month: string; day: string; hour: string; minute: string; second: string };
}

/** Local calendar date "YYYY-MM-DD" of an instant. */
export const localDateKey = (d: Date, tz: string) => {
  const p = parts(d, tz);
  return `${p.year}-${p.month}-${p.day}`;
};

/** Local wall-clock "HH:MM" of an instant. */
export const localTime = (d: Date, tz: string) => {
  const p = parts(d, tz);
  return `${p.hour}:${p.minute}`;
};

/** Minutes the zone is ahead of UTC at that instant (e.g. +330 for Asia/Kolkata). */
export function tzOffsetMinutes(d: Date, tz: string) {
  const p = parts(d, tz);
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return Math.round((asUtc - Math.floor(d.getTime() / 1000) * 1000) / 60_000);
}

/** UTC instant of a local date + "HH:MM" in the zone. Uses the offset at that moment (DST-safe for non-gap times). */
export function zonedTimeToUtc(dateKey: string, hhmm: string, tz: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number) as [number, number, number];
  const [h, min] = hhmm.split(':').map(Number) as [number, number];
  const guess = new Date(Date.UTC(y, m - 1, d, h, min));
  const first = new Date(guess.getTime() - tzOffsetMinutes(guess, tz) * 60_000);
  // Second pass corrects for an offset change between the guess and the result.
  return new Date(guess.getTime() - tzOffsetMinutes(first, tz) * 60_000);
}

/** [start, end) UTC instants covering a local calendar day. */
export function localDayBounds(dateKey: string, tz: string) {
  return { start: zonedTimeToUtc(dateKey, '00:00', tz), end: zonedTimeToUtc(addDays(dateKey, 1), '00:00', tz) };
}

export function addDays(dateKey: string, n: number) {
  const d = new Date(`${dateKey}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Inclusive list of date keys. */
export function dateRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** 0 = Sunday … 6 = Saturday for a date key (calendar weekday, zone-independent). */
export const weekday = (dateKey: string) => new Date(`${dateKey}T00:00:00Z`).getUTCDay();

/** Date-only column value for a date key. */
export const dbDate = (dateKey: string) => new Date(`${dateKey}T00:00:00Z`);
export const keyOfDbDate = (d: Date) => d.toISOString().slice(0, 10);

export const minutesBetween = (a: Date, b: Date) => Math.max(0, Math.round((b.getTime() - a.getTime()) / 60_000));
