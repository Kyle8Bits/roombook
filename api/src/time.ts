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

/** A real calendar day as YYYY-MM-DD: "2026-02-30" is refused rather than read as 2 March. */
export function isDate(d: unknown): d is string {
  if (typeof d !== "string" || !DATE.test(d)) return false;
  const t = Date.parse(`${d}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === d;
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
 *  Compared in minutes: as text, "9:30" would sort after "10:00". */
export function overlaps(a: Range, b: Range): boolean {
  const [as, ae, bs, be] = [a.start, a.end, b.start, b.end].map((t) => toMinutes(t) ?? NaN);
  return as < be && bs < ae;
}

/** The date and the same weekday in each of the following weeks, `weeks` dates in all. */
export function weeklyDates(date: string, weeks: number): string[] {
  const first = Date.parse(`${date}T00:00:00Z`);
  return Array.from({ length: weeks }, (_, i) => new Date(first + i * 7 * 86_400_000).toISOString().slice(0, 10));
}

export function byStart(a: Range, b: Range): number {
  return (toMinutes(a.start) ?? 0) - (toMinutes(b.start) ?? 0);
}
