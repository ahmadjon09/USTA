import type { CreationDateFilter, ExportPeriod } from './types';

const DAY = 86_400_000;
const TASHKENT_OFFSET = 5 * 3_600_000;

/** Start of a Tashkent calendar day, represented as a UTC ISO timestamp. */
function dayStart(day: string) {
  return new Date(`${day}T00:00:00.000+05:00`).toISOString();
}

function shiftDay(day: string, amount: number) {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

/** Tashkent calendar day (`YYYY-MM-DD`) for a given instant. */
export function tashkentDay(now = new Date()) {
  return new Date(now.getTime() + TASHKENT_OFFSET).toISOString().slice(0, 10);
}

/** True for a real `YYYY-MM-DD` calendar date (rejects 2026-02-31). */
export function isIsoDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * Return a half-open UTC range for a Tashkent-local intake-date filter.
 * Half-open ranges avoid relying on timestamp precision at midnight.
 */
export function creationDateRange(
  filter: CreationDateFilter | undefined,
  now = new Date(),
): { from: string; to: string } | null {
  if (!filter) return null;
  const today = tashkentDay(now);
  if (filter === 'today') {
    return { from: dayStart(today), to: dayStart(shiftDay(today, 1)) };
  }
  if (filter === 'yesterday') {
    const yesterday = shiftDay(today, -1);
    return { from: dayStart(yesterday), to: dayStart(today) };
  }
  const month = today.slice(0, 8) + '01';
  const nextMonthDate = new Date(`${month}T00:00:00.000Z`);
  nextMonthDate.setUTCMonth(nextMonthDate.getUTCMonth() + 1);
  return {
    from: dayStart(month),
    to: dayStart(nextMonthDate.toISOString().slice(0, 10)),
  };
}

/**
 * Resolve the export dialog's period into a half-open intake range.
 *
 * - `all`    → no bound (the complete history).
 * - `month`  → from the 1st of the current Tashkent month to the 1st of the next.
 * - `year`   → from 1 January of the current Tashkent year to 1 January next year.
 * - `custom` → `from` (inclusive) through `to` (inclusive) as Tashkent days.
 *
 * Invalid or missing custom bounds resolve to `null`, which the API turns into
 * a validation error instead of silently exporting the wrong slice.
 */
export function exportDateRange(
  period: ExportPeriod,
  from?: string | null,
  to?: string | null,
  now = new Date(),
): { from: string; to: string } | null {
  if (period === 'all') return null;
  const today = tashkentDay(now);
  if (period === 'month') {
    const start = today.slice(0, 8) + '01';
    const next = new Date(`${start}T00:00:00.000Z`);
    next.setUTCMonth(next.getUTCMonth() + 1);
    return { from: dayStart(start), to: dayStart(next.toISOString().slice(0, 10)) };
  }
  if (period === 'year') {
    const start = today.slice(0, 4) + '-01-01';
    const next = new Date(`${start}T00:00:00.000Z`);
    next.setUTCFullYear(next.getUTCFullYear() + 1);
    return { from: dayStart(start), to: dayStart(next.toISOString().slice(0, 10)) };
  }
  // Custom range: both bounds are Tashkent days and `to` is inclusive.
  if (!from || !isIsoDate(from)) return null;
  const end = to && isIsoDate(to) && to >= from ? to : from;
  return { from: dayStart(from), to: dayStart(shiftDay(end, 1)) };
}

export const ACTIVITY_WINDOW_MS = DAY;
