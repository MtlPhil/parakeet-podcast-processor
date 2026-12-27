import { describe, expect, it } from 'vitest';
import { formatDate, formatDateTime, formatLongDate, formatTime } from './dates';

const now = new Date(2026, 11, 21, 9, 0);

describe('dates', () => {
  it('writes a day with a month name, never as numbers', () => {
    expect(formatDate('2026-12-19', now)).toBe('Dec 19');
    expect(formatDate('2025-11-12', now)).toBe('Nov 12, 2025');
    expect(formatLongDate('2026-12-20')).toBe('Sunday, December 20');
  });

  it('reads naive API timestamps as UTC and writes 24-hour times', () => {
    const local = new Date(Date.UTC(2026, 11, 21, 4, 5));
    const expected = `${String(local.getHours()).padStart(2, '0')}:05`;
    expect(formatTime('2026-12-21T04:05:00')).toBe(expected);
    expect(formatTime('2026-12-21 04:05:00')).toBe(expected);
  });

  it('gives the time alone for today and the date otherwise', () => {
    const today = new Date(2026, 11, 21, 8, 30);
    expect(formatDateTime(today.toISOString(), now)).toBe('08:30');
    expect(formatDateTime(new Date(2026, 11, 18, 8, 30).toISOString(), now)).toBe('Dec 18, 08:30');
  });

  it('is empty for nothing or nonsense', () => {
    expect(formatDate(null)).toBe('');
    expect(formatDateTime('not a date')).toBe('');
  });
});
