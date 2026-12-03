import { describe, expect, it } from 'vitest';
import { addDays, dateRange, localDateKey, localDayBounds, localTime, tzOffsetMinutes, weekday, zonedTimeToUtc } from '../src/utils/dates.js';

describe('timezone date helpers', () => {
  it('buckets instants into local days', () => {
    // 20:00 UTC on 1 Dec is 01:30 on 2 Dec in India
    const d = new Date('2026-12-01T20:00:00Z');
    expect(localDateKey(d, 'Asia/Kolkata')).toBe('2026-12-02');
    expect(localTime(d, 'Asia/Kolkata')).toBe('01:30');
    expect(localDateKey(d, 'America/New_York')).toBe('2026-12-01');
  });

  it('converts local wall time to UTC, including across DST', () => {
    expect(zonedTimeToUtc('2026-12-02', '09:00', 'Asia/Kolkata').toISOString()).toBe('2026-12-02T03:30:00.000Z');
    expect(tzOffsetMinutes(new Date('2026-07-01T12:00:00Z'), 'America/New_York')).toBe(-240);
    expect(zonedTimeToUtc('2026-07-01', '09:00', 'America/New_York').toISOString()).toBe('2026-07-01T13:00:00.000Z');
    expect(zonedTimeToUtc('2026-12-01', '09:00', 'America/New_York').toISOString()).toBe('2026-12-01T14:00:00.000Z');
  });

  it('day bounds span exactly one local day', () => {
    const { start, end } = localDayBounds('2026-12-02', 'Asia/Kolkata');
    expect(start.toISOString()).toBe('2026-12-01T18:30:00.000Z');
    expect(end.toISOString()).toBe('2026-12-02T18:30:00.000Z');
  });

  it('date arithmetic', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(dateRange('2026-02-27', '2026-03-02')).toEqual(['2026-02-27', '2026-02-28', '2026-03-01', '2026-03-02']);
    expect(weekday('2026-12-06')).toBe(0); // Sunday
  });
});
