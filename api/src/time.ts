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
  if (typeof d !== "string" || !DATE.test(d)) return false;
  const ms = Date.parse(`${d}T00:00:00Z`);
  // Reject impossible dates (e.g. 2027-02-30) that Date.parse silently rolls over to another day.
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === d;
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

/** Two ranges on the same day overlap when each starts before the other ends; touching ranges don't.
 *  Compared by minutes, not as strings, so "9:00" sorts before "10:00" (lexically it would not). */
export function overlaps(a: Range, b: Range): boolean {
  const mins = (t: string) => toMinutes(t) ?? 0;
  return mins(a.start) < mins(b.end) && mins(b.start) < mins(a.end);
}

export function byStart(a: Range, b: Range): number {
  return (toMinutes(a.start) ?? 0) - (toMinutes(b.start) ?? 0);
}

/** `weeks` consecutive weekly dates starting at `date` (inclusive), as YYYY-MM-DD, in UTC so DST never shifts a day. */
export function weeklyDates(date: string, weeks: number): string[] {
  const start = Date.parse(`${date}T00:00:00Z`);
  return Array.from({ length: weeks }, (_, k) => new Date(start + k * 7 * 86_400_000).toISOString().slice(0, 10));
}
