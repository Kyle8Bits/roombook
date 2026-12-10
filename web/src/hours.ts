import type { Room } from "./api";

// Half-hour steps between 8:00 and 20:00, as "H:MM": the times the API accepts (api/src/time.ts).
export const TIMES = Array.from({ length: 25 }, (_, i) => {
  const minutes = 8 * 60 + i * 30;
  return `${Math.floor(minutes / 60)}:${minutes % 60 === 0 ? "00" : "30"}`;
});

// The longest-booking choices, in minutes: half an hour up to the whole day.
export const LENGTHS = TIMES.slice(1).map((_, i) => (i + 1) * 30);

export function toMinutes(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}

/** A booking length in words, worded like the API's messages (api/src/time.ts duration): "30 minutes", "1 hour", "1½ hours", "2 hours". */
export function duration(minutes: number): string {
  if (minutes < 60) return `${minutes} minutes`;
  const hours = `${Math.floor(minutes / 60)}${minutes % 60 ? "½" : ""}`;
  return `${hours} ${hours === "1" ? "hour" : "hours"}`;
}

/** Start times the room allows: from opening until half an hour before closing. */
export function startTimes(room: Room): string[] {
  return TIMES.filter((t) => toMinutes(t) >= toMinutes(room.openTime) && toMinutes(t) < toMinutes(room.closeTime));
}

/** End times after `start`, up to the room's closing time and its longest booking. */
export function endTimes(room: Room, start: string): string[] {
  const from = toMinutes(start);
  const last = Math.min(toMinutes(room.closeTime), room.maxMinutes === null ? Infinity : from + room.maxMinutes);
  return TIMES.filter((t) => toMinutes(t) > from && toMinutes(t) <= last);
}

/** `current` when it is still an allowed end for `start`; otherwise an hour after the start, or the latest allowed end. */
export function allowedEnd(room: Room, start: string, current: string): string {
  const ends = endTimes(room, start);
  if (ends.includes(current)) return current;
  const hourLater = ends.find((t) => toMinutes(t) === toMinutes(start) + 60);
  return hourLater ?? ends[ends.length - 1];
}
