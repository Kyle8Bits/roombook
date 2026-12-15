import type { Room } from "./api";

export const toMinutes = (time: string) => {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
};

export const fromMinutes = (minutes: number) => `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;

/** Half-hour steps from `from` to `to`, both included. */
export function halfHours(from: string, to: string): string[] {
  const times: string[] = [];
  for (let m = toMinutes(from); m <= toMinutes(to); m += 30) times.push(fromMinutes(m));
  return times;
}

/** "30 min", "1 h", "1 h 30". */
export const shortLimit = (minutes: number) =>
  minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60}` : ""}`;

/** "30 minutes", "1 hour", "1 hour 30 minutes", "2 hours". */
export function longLimit(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const hours = h === 0 ? "" : `${h} hour${h === 1 ? "" : "s"}`;
  const mins = m === 0 ? "" : `${m} minutes`;
  return [hours, mins].filter(Boolean).join(" ");
}

/** The closing times a room that opens at `opens` can have: from half an hour later to 20:00. */
export const closeTimes = (opens: string) => halfHours(fromMinutes(toMinutes(opens) + 30), "20:00");

export const startTimes = (room: Room) => halfHours(room.opens, fromMinutes(toMinutes(room.closes) - 30));

export function endTimes(room: Room, start: string): string[] {
  const s = toMinutes(start);
  const last = Math.min(toMinutes(room.closes), room.maxMinutes === null ? Infinity : s + room.maxMinutes);
  return halfHours(fromMinutes(s + 30), fromMinutes(last));
}

/** `end` if allowed, else the last allowed end when it is past it, else the first. */
export function fitEnd(ends: string[], end: string): string {
  if (ends.includes(end)) return end;
  return toMinutes(end) > toMinutes(ends[ends.length - 1]) ? ends[ends.length - 1] : ends[0];
}

/** The slot the booking form starts on: 10:00 when the room allows it, else opening, for an hour or as long as allowed. */
export function defaultSlot(room: Room): { start: string; end: string } {
  const start = startTimes(room).includes("10:00") ? "10:00" : room.opens;
  return { start, end: fitEnd(endTimes(room, start), fromMinutes(toMinutes(start) + 60)) };
}

/** "1 upcoming booking no longer fits", "3 upcoming bookings no longer fit". */
export const noLongerFit = (n: number) => `${n} upcoming booking${n === 1 ? "" : "s"} no longer fit${n === 1 ? "s" : ""}`;
