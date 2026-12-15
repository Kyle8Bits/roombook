export type Range = { start: string; end: string };
/** A room's opening hours and longest booking (null: no limit). */
export type Hours = { opens: string; closes: string; maxMinutes: number | null };

const TIME = /^(\d{1,2}):(00|30)$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const OPEN = 8 * 60;
export const CLOSE = 20 * 60;

/** "H:MM" for minutes since midnight. */
export function toTime(minutes: number): string {
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
}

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

/** A length in minutes as people say it: "30 minutes", "2 hours", "1 hour 30 minutes". */
export function formatLength(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const hours = h === 0 ? "" : h === 1 ? "1 hour" : `${h} hours`;
  const mins = m === 0 ? "" : `${m} minutes`;
  return [hours, mins].filter(Boolean).join(" ");
}

/** The hours from a request as stored (times as "H:MM"), or a message saying what's wrong. */
export function parseHours(h: { opens: unknown; closes: unknown; maxMinutes: unknown }): Hours | string {
  const opens = typeof h.opens === "string" ? toMinutes(h.opens) : null;
  const closes = typeof h.closes === "string" ? toMinutes(h.closes) : null;
  if (opens === null || closes === null) return "Opening and closing times must be on the hour or half hour.";
  if (opens < OPEN || closes > CLOSE) return `Opening hours must be between ${toTime(OPEN)} and ${toTime(CLOSE)}.`;
  if (closes <= opens) return "The closing time must be after the opening time.";
  const max = h.maxMinutes;
  if (max !== null && (typeof max !== "number" || !Number.isInteger(max) || max < 30 || max % 30 !== 0)) {
    return "The longest booking must be a whole number of half hours, or no limit.";
  }
  return { opens: toTime(opens), closes: toTime(closes), maxMinutes: max };
}

/** Minutes since midnight for a time read back from the database, which only holds valid times. */
function stored(t: string): number {
  const minutes = toMinutes(t);
  if (minutes === null) throw new Error(`Not a valid stored time: ${t}`);
  return minutes;
}

/** Whether a booking starts before the room opens or ends after it closes. */
export function outsideHours(r: Range, h: Pick<Hours, "opens" | "closes">): boolean {
  return stored(r.start) < stored(h.opens) || stored(r.end) > stored(h.closes);
}

/** Why a room can't take this booking (closed then, or too long), or null when it can. */
export function roomProblem(r: Range, room: Hours & { name: string }): string | null {
  if (outsideHours(r, room)) return `${room.name} is open ${room.opens}–${room.closes}.`;
  if (room.maxMinutes !== null && stored(r.end) - stored(r.start) > room.maxMinutes) {
    return `${room.name} can be booked for at most ${formatLength(room.maxMinutes)}.`;
  }
  return null;
}

/** Two ranges on the same day overlap when each starts before the other ends; touching ranges don't. */
export function overlaps(a: Range, b: Range): boolean {
  return a.start < b.end && b.start < a.end;
}

export function byStart(a: Range, b: Range): number {
  return (toMinutes(a.start) ?? 0) - (toMinutes(b.start) ?? 0);
}
