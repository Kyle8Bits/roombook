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

/** Minutes since midnight for a time that passed timeProblem; throws on anything else. */
function minutes(t: string): number {
  const m = toMinutes(t);
  if (m === null) throw new Error(`Not a booking time: ${t}`);
  return m;
}

/** Two ranges on the same day overlap when each starts before the other ends; touching ranges don't.
 *  Compared in minutes, not as text: "9:00" sorts after "10:00" as a string. */
export function overlaps(a: Range, b: Range): boolean {
  return minutes(a.start) < minutes(b.end) && minutes(b.start) < minutes(a.end);
}

export function byStart(a: Range, b: Range): number {
  return minutes(a.start) - minutes(b.start);
}
