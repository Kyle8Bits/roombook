import type { Room } from "./api";

function toMinutes(t: string): number {
  const [h, m] = t.split(":");
  return Number(h) * 60 + Number(m);
}

/** Half-hour times from `from` to `to` minutes since midnight, both included, as "H:MM". */
function halfHours(from: number, to: number): string[] {
  const times: string[] = [];
  for (let m = from; m <= to; m += 30) times.push(`${Math.floor(m / 60)}:${m % 60 === 0 ? "00" : "30"}`);
  return times;
}

/** The times a room can open or close: 8:00 to 20:00. */
export const DAY_TIMES = halfHours(8 * 60, 20 * 60);

/** Start times the room allows: from opening to the last half hour before closing. */
export function startTimes(room: Room): string[] {
  return halfHours(toMinutes(room.opens), toMinutes(room.closes) - 30);
}

/** End times the room allows after `start`: up to closing and up to its longest booking. */
export function endTimes(room: Room, start: string): string[] {
  const s = toMinutes(start);
  return halfHours(s + 30, Math.min(toMinutes(room.closes), s + (room.maxMinutes ?? Infinity)));
}

/** "30 minutes", "1 hour", "1.5 hours", "2 hours". */
export function duration(minutes: number): string {
  if (minutes < 60) return `${minutes} minutes`;
  return minutes === 60 ? "1 hour" : `${minutes / 60} hours`;
}

/** "9:00–17:00 · up to 2 hours" or "8:00–20:00 · no limit". */
export function rulesText(room: Room): string {
  return `${room.opens}–${room.closes} · ${room.maxMinutes === null ? "no limit" : `up to ${duration(room.maxMinutes)}`}`;
}
