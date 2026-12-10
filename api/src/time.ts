export type Range = { start: string; end: string };
/** A room's opening hours in minutes since midnight, and its longest booking in minutes (null: no limit). */
export type Hours = { open: number; close: number; maxMinutes: number | null };

const TIME = /^(\d{1,2}):(00|30)$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const OPEN = 8 * 60;
export const CLOSE = 20 * 60;
export const LONGEST = CLOSE - OPEN;

/** Minutes since midnight for "H:MM", or null when it isn't on the hour or half hour. */
export function toMinutes(t: string): number | null {
  const m = TIME.exec(t);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** "H:MM" for minutes since midnight, the way the app shows and accepts times. */
export function toTime(minutes: number): string {
  return `${Math.floor(minutes / 60)}:${minutes % 60 === 0 ? "00" : "30"}`;
}

/** A booking length in words: "30 minutes", "1 hour", "1½ hours", "2 hours". */
export function duration(minutes: number): string {
  if (minutes < 60) return `${minutes} minutes`;
  const hours = `${Math.floor(minutes / 60)}${minutes % 60 ? "½" : ""}`;
  return `${hours} ${hours === "1" ? "hour" : "hours"}`;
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

/** Why a booking breaks a room's hours or longest booking, or null when it doesn't. Expects valid times. */
export function roomTimeProblem(r: Range, room: Hours & { name: string }): string | null {
  const s = toMinutes(r.start) as number;
  const e = toMinutes(r.end) as number;
  if (s < room.open || e > room.close) return `${room.name} is open ${toTime(room.open)}–${toTime(room.close)}.`;
  if (room.maxMinutes !== null && e - s > room.maxMinutes) return `${room.name} can be booked for at most ${duration(room.maxMinutes)}.`;
  return null;
}

/** Whether a booking lies (partly) outside a room's current opening hours. */
export function outsideHours(r: Range, hours: Pick<Hours, "open" | "close">): boolean {
  const s = toMinutes(r.start);
  const e = toMinutes(r.end);
  return s === null || e === null || s < hours.open || e > hours.close;
}

/** Two ranges on the same day overlap when each starts before the other ends; touching ranges don't. */
export function overlaps(a: Range, b: Range): boolean {
  return a.start < b.end && b.start < a.end;
}

export function byStart(a: Range, b: Range): number {
  return (toMinutes(a.start) ?? 0) - (toMinutes(b.start) ?? 0);
}
