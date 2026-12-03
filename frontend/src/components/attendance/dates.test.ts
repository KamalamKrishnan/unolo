import { describe, expect, it, vi } from 'vitest';
import { addDaysKey, dateToKey, dayLabel, daysBetween, keyLabel, keyToDate, rangeKeys, todayIn, weekdayOf } from './index';

describe('attendance date helpers', () => {
  it('today follows the company timezone, not the browser', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T20:00:00Z')); // already 2 Dec in India
    expect(todayIn('Asia/Kolkata')).toBe('2026-12-02');
    expect(todayIn('America/New_York')).toBe('2026-12-01');
    vi.useRealTimers();
  });

  it('day arithmetic crosses months and years', () => {
    expect(addDaysKey('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDaysKey('2026-03-01', -1)).toBe('2026-02-28');
    expect(daysBetween('2026-11-27', '2026-12-03')).toBe(6);
    expect(rangeKeys('2026-02-27', '2026-03-01')).toEqual(['2026-02-27', '2026-02-28', '2026-03-01']);
  });

  it('labels and picker round-trips', () => {
    expect(weekdayOf('2026-12-06')).toBe(0);
    expect(dayLabel('2026-12-03')).toEqual({ dow: 'Thu', date: '03 Dec' });
    expect(keyLabel('2026-12-03')).toBe('03-12-2026');
    expect(dateToKey(keyToDate('2026-12-03'))).toBe('2026-12-03');
  });
});
