export type Range = { start: string; end: string };
/** A room's rules in minutes since midnight; maxMinutes null means no limit. */
export type Hours = { opens: number; closes: number; maxMinutes: number | null };
export type Rule = "hours" | "limit";
/** A local date and time of day in minutes since midnight. */
export type Moment = { day: string; minutes: number };

const TIME = /^(\d{1,2}):(00|30)$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const OPEN = 8 * 60;
export const CLOSE = 20 * 60;

/** Minutes since midnight for "H:MM", or null when it isn't on the hour or half hour. */
export function toMinutes(t: string): number | null {
  const m = TIME.exec(t);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** "H:MM" for minutes since midnight. */
export function toTime(m: number): string {
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
}

/** "30 minutes", "1 hour", "1 hour 30 minutes", "2 hours". */
export function duration(m: number): string {
  const h = Math.floor(m / 60);
  return [h && `${h} hour${h > 1 ? "s" : ""}`, m % 60 && `${m % 60} minutes`].filter(Boolean).join(" ");
}

/** The local date as YYYY-MM-DD, like the web app's today(). */
export function today(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/** The local date and time now, to tell bookings that have ended from upcoming ones. */
export function now(d = new Date()): Moment {
  return { day: today(d), minutes: d.getHours() * 60 + d.getMinutes() };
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

/** Which of a room's rules a booking breaks, opening hours first, or null when it fits. */
export function breaksRule(r: Range, h: Hours): Rule | null {
  const s = toMinutes(r.start) ?? 0;
  const e = toMinutes(r.end) ?? 0;
  if (s < h.opens || e > h.closes) return "hours";
  if (h.maxMinutes !== null && e - s > h.maxMinutes) return "limit";
  return null;
}

/** Like breaksRule for a booking that ends after `at`; one that has ended no longer matters and never counts as not fitting. */
export function doesNotFit(b: Range & { date: string }, h: Hours, at: Moment): Rule | null {
  const ended = b.date < at.day || (b.date === at.day && (toMinutes(b.end) ?? 0) <= at.minutes);
  return ended ? null : breaksRule(b, h);
}

/** Two ranges on the same day overlap when each starts before the other ends; touching ranges don't. */
export function overlaps(a: Range, b: Range): boolean {
  return a.start < b.end && b.start < a.end;
}

export function byStart(a: Range, b: Range): number {
  return (toMinutes(a.start) ?? 0) - (toMinutes(b.start) ?? 0);
}
