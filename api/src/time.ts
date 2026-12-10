export type Range = { start: string; end: string };
/** A room's opening hours and longest booking; maxMinutes null means no limit. */
export type Hours = { opens: string; closes: string; maxMinutes: number | null };
export type RoomRules = Hours & { name: string };

const TIME = /^(\d{1,2}):(00|30)$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const OPEN = 8 * 60;
export const CLOSE = 20 * 60;

/** Minutes since midnight for "H:MM", or null when it isn't on the hour or half hour. */
export function toMinutes(t: string): number | null {
  const m = TIME.exec(t);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** "H:MM" for minutes since midnight on the hour or half hour. */
export function toTime(minutes: number): string {
  return `${Math.floor(minutes / 60)}:${minutes % 60 === 0 ? "00" : "30"}`;
}

/** Today's date on this server, as YYYY-MM-DD. */
export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function isDate(d: unknown): d is string {
  return typeof d === "string" && DATE.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));
}

/** Why a booking's times are not half hours with the end after the start, or null when they are. Its room's hours keep it within 8:00–20:00. */
export function timeProblem(r: Range): string | null {
  const s = toMinutes(r.start);
  const e = toMinutes(r.end);
  if (s === null || e === null) return "Times must be on the hour or half hour.";
  if (e <= s) return "The end time must be after the start time.";
  return null;
}

/** "30 minutes", "1 hour", "1.5 hours", "2 hours". */
function duration(minutes: number): string {
  if (minutes < 60) return `${minutes} minutes`;
  return minutes === 60 ? "1 hour" : `${minutes / 60} hours`;
}

/**
 * Why a booking that passes timeProblem breaks its room's hours or longest booking, or null when it doesn't.
 * `changedRules` words it for a booking made before the room's rules changed.
 */
export function ruleProblem(room: RoomRules, r: Range, { changedRules = false } = {}): string | null {
  const s = toMinutes(r.start) ?? 0;
  const e = toMinutes(r.end) ?? 0;
  if (s < (toMinutes(room.opens) ?? OPEN) || e > (toMinutes(room.closes) ?? CLOSE)) {
    const hours = `${room.opens}–${room.closes}`;
    return changedRules ? `Outside hours: ${room.name} is now open ${hours}.` : `${room.name} is open ${hours}.`;
  }
  if (room.maxMinutes !== null && e - s > room.maxMinutes) {
    const most = duration(room.maxMinutes);
    return changedRules ? `Over the limit: ${room.name} can now be booked for at most ${most}.` : `${room.name} can be booked for at most ${most}.`;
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
