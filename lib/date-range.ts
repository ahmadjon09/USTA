import type { CreationDateFilter } from './types';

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

/**
 * Return a half-open UTC range for a Tashkent-local intake-date filter.
 * Half-open ranges avoid relying on timestamp precision at midnight.
 */
export function creationDateRange(
  filter: CreationDateFilter | undefined,
  now = new Date(),
): { from: string; to: string } | null {
  if (!filter) return null;
  const today = new Date(now.getTime() + TASHKENT_OFFSET).toISOString().slice(0, 10);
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

export const ACTIVITY_WINDOW_MS = DAY;
