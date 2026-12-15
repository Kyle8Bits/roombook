import type { FastifyInstance } from "fastify";
import { requireAdmin, requireUser } from "../auth.js";
import type { Db } from "../db.js";
import { CLOSE, type Hours, type Range, OPEN, byStart, isDate, misfit, now, toMinutes, toTime } from "../time.js";

type RoomBody = { name?: unknown; floor?: unknown; capacity?: unknown; opens?: unknown; closes?: unknown; maxMinutes?: unknown };
type Params = { id: string };
export type RoomRow = Hours & { id: number; name: string; floor: number; capacity: number };

export const ROOM = "SELECT id, name, floor, capacity, opens, closes, max_minutes AS maxMinutes FROM rooms";
const DEFAULT_HOURS: Hours = { opens: OPEN, closes: CLOSE, maxMinutes: null };

const roomJson = (r: RoomRow) => ({ ...r, opens: toTime(r.opens), closes: toTime(r.closes) });

function clock(t: unknown): number | null {
  const m = typeof t === "string" ? toMinutes(t) : null;
  return m !== null && m >= OPEN && m <= CLOSE ? m : null;
}

/** A longest booking from 30 minutes to 12 hours in half-hour steps. */
function isLimit(m: unknown): m is number {
  return typeof m === "number" && Number.isInteger(m) && m % 30 === 0 && m >= 30 && m <= 720;
}

/** The room's rules from a request body, falling back to `current` for fields it leaves out, or what's wrong. */
function hoursFields(body: RoomBody, current: Hours): Hours | string {
  const opens = body.opens === undefined ? current.opens : clock(body.opens);
  const closes = body.closes === undefined ? current.closes : clock(body.closes);
  const maxMinutes = body.maxMinutes === undefined ? current.maxMinutes : body.maxMinutes;
  if (opens === null || closes === null) return "Opening and closing must be on the hour or half hour, from 8:00 to 20:00.";
  if (closes <= opens) return "Closing must be after opening.";
  if (maxMinutes !== null && !isLimit(maxMinutes)) return "The longest booking must be from 30 minutes to 12 hours in half-hour steps.";
  return { opens, closes, maxMinutes };
}

/** The room fields from a request body, or a message saying what's wrong. */
function roomFields(body: RoomBody | undefined, current: Hours): Omit<RoomRow, "id"> | string {
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const { floor, capacity } = body ?? {};
  if (!name || name.length > 60) return "A room needs a name of at most 60 characters.";
  if (!Number.isInteger(floor)) return "The floor must be a whole number.";
  if (!Number.isInteger(capacity) || (capacity as number) < 1) return "The capacity must be a whole number of at least 1.";
  const hours = hoursFields(body ?? {}, current);
  if (typeof hours === "string") return hours;
  return { name, floor: floor as number, capacity: capacity as number, ...hours };
}

export function registerRoomRoutes(app: FastifyInstance, db: Db): void {
  const getRoom = (id: number | bigint) => db.prepare(`${ROOM} WHERE id = ?`).get(id) as RoomRow | undefined;

  app.get("/api/rooms", async (req, reply) => {
    if (!requireUser(req, reply)) return reply;
    return (db.prepare(`${ROOM} ORDER BY name`).all() as RoomRow[]).map(roomJson);
  });

  app.get<{ Params: Params }>("/api/rooms/:id", async (req, reply) => {
    if (!requireUser(req, reply)) return reply;
    const room = getRoom(Number(req.params.id));
    return room ? roomJson(room) : reply.code(404).send({ error: "No such room." });
  });

  app.get<{ Params: Params; Querystring: { date?: string } }>("/api/rooms/:id/bookings", async (req, reply) => {
    if (!requireUser(req, reply)) return reply;
    if (!isDate(req.query.date)) return reply.code(400).send({ error: "Give a date as YYYY-MM-DD." });
    const rows = db
      .prepare(
        `SELECT b.id, b.date, b.start_time AS start, b.end_time AS end, b.user_id AS userId, u.name AS userName
         FROM bookings b JOIN users u ON u.id = b.user_id WHERE b.room_id = ? AND b.date = ?`,
      )
      .all(Number(req.params.id), req.query.date) as { start: string; end: string }[];
    return rows.sort(byStart);
  });

  app.post<{ Body: RoomBody }>("/api/rooms", async (req, reply) => {
    if (!requireAdmin(req, reply)) return reply;
    const f = roomFields(req.body, DEFAULT_HOURS);
    if (typeof f === "string") return reply.code(400).send({ error: f });
    const { lastInsertRowid } = db
      .prepare("INSERT INTO rooms (name, floor, capacity, opens, closes, max_minutes) VALUES (?, ?, ?, ?, ?, ?)")
      .run(f.name, f.floor, f.capacity, f.opens, f.closes, f.maxMinutes);
    return reply.code(201).send(roomJson(getRoom(lastInsertRowid)!));
  });

  app.put<{ Params: Params; Body: RoomBody }>("/api/rooms/:id", async (req, reply) => {
    if (!requireAdmin(req, reply)) return reply;
    const id = Number(req.params.id);
    const current = getRoom(id);
    if (!current) return reply.code(404).send({ error: "No such room." });
    const f = roomFields(req.body, current);
    if (typeof f === "string") return reply.code(400).send({ error: f });
    db.prepare("UPDATE rooms SET name = ?, floor = ?, capacity = ?, opens = ?, closes = ?, max_minutes = ? WHERE id = ?")
      .run(f.name, f.floor, f.capacity, f.opens, f.closes, f.maxMinutes, id);
    const bookings = db
      .prepare("SELECT date, start_time AS start, end_time AS end FROM bookings WHERE room_id = ?")
      .all(id) as (Range & { date: string })[];
    const at = now();
    return { ...roomJson({ id, ...f }), notFitting: bookings.filter((b) => misfit(b, f, at)).length };
  });

  app.delete<{ Params: Params }>("/api/rooms/:id", async (req, reply) => {
    if (!requireAdmin(req, reply)) return reply;
    const { changes } = db.prepare("DELETE FROM rooms WHERE id = ?").run(Number(req.params.id));
    return changes ? reply.code(204).send() : reply.code(404).send({ error: "No such room." });
  });
}
