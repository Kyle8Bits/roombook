import type { Room } from "./api";

/** Minutes since midnight for "H:MM". */
export function toMinutes(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}

/** "H:MM" for minutes since midnight (on the hour or half hour). */
export function toTime(minutes: number): string {
  return `${Math.floor(minutes / 60)}:${minutes % 60 === 0 ? "00" : "30"}`;
}

/** The time `minutes` after `t`. */
export function addMinutes(t: string, minutes: number): string {
  return toTime(toMinutes(t) + minutes);
}

/** Half-hour steps from `from` to `to`, both included, as "H:MM". */
export function timesBetween(from: string, to: string): string[] {
  const times: string[] = [];
  for (let m = toMinutes(from); m <= toMinutes(to); m += 30) times.push(toTime(m));
  return times;
}

/** The app's whole day: bookings and opening hours fall between 8:00 and 20:00. */
export const TIMES = timesBetween("8:00", "20:00");

/** A length in minutes as people say it: "30 minutes", "2 hours", "1 hour 30 minutes". */
export function formatLength(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const hours = h === 0 ? "" : h === 1 ? "1 hour" : `${h} hours`;
  const mins = m === 0 ? "" : `${m} minutes`;
  return [hours, mins].filter(Boolean).join(" ");
}

/** A room's hours as shown to people: "9:00–17:00 · at most 2 hours", or "8:00–20:00" with no limit. */
export function hoursText(room: Room): string {
  const open = `${room.opens}–${room.closes}`;
  return room.maxMinutes === null ? open : `${open} · at most ${formatLength(room.maxMinutes)}`;
}
