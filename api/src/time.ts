export type Range = { start: string; end: string };

const TIME = /^(\d{1,2}):(00|30)$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const OPEN = 8 * 60;
export const CLOSE = 20 * 60;

/** Minutes since midnight for "H:MM", or null when it isn't on the hour or half hour. */
export function toMinutes(t: string): number | null {
  const m = TIME.exec(t);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export function isDate(d: unknown): d is string {
  return typeof d === "string" && DATE.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));
}

/** Why a booking's times are not acceptable, or null when they are. */
export function timeProblem(r: Range): string | null {
  const s = toMinutes(r.start);
  const e = toMinutes(r.end);
  if (s === null || e === null) return "Times must be on the hour or half hour.";
  if (s < OPEN || e > CLOSE) return "Bookings must be between 8:00 and 20:00.";
  if (e <= s) return "The end time must be after the start time.";
  return null;
}

/**
 * Two ranges on the same day overlap when each starts before the other ends; touching ranges don't.
 * Compared by minutes, not by the "H:MM" strings: times are stored unpadded ("9:00"), so a string
 * order puts "9:00" after "10:00" and would miss morning clashes. A time off the half-hour grid can
 * only come from corrupt or legacy data (timeProblem rejects it on the way in); such a range is
 * treated as conflicting, so a booking is never silently written over a range we cannot read.
 */
export function overlaps(a: Range, b: Range): boolean {
  const aStart = toMinutes(a.start);
  const aEnd = toMinutes(a.end);
  const bStart = toMinutes(b.start);
  const bEnd = toMinutes(b.end);
  if (aStart === null || aEnd === null || bStart === null || bEnd === null) return true;
  return aStart < bEnd && bStart < aEnd;
}

export function byStart(a: Range, b: Range): number {
  return (toMinutes(a.start) ?? 0) - (toMinutes(b.start) ?? 0);
}
