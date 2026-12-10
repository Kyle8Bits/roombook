import type { FastifyInstance } from "fastify";
import { requireAdmin, requireUser } from "../auth.js";
import type { Db } from "../db.js";
import { CLOSE, type Hours, OPEN, type RoomRules, byStart, isDate, toMinutes, toTime } from "../time.js";

type RoomBody = { name?: unknown; floor?: unknown; capacity?: unknown; opens?: unknown; closes?: unknown; maxMinutes?: unknown };
type Params = { id: string };
type Room = RoomRules & { id: number; floor: number; capacity: number };

const DEFAULT_HOURS: Hours = { opens: toTime(OPEN), closes: toTime(CLOSE), maxMinutes: null };
const ROOMS = "SELECT id, name, floor, capacity, open_time AS opens, close_time AS closes, max_minutes AS maxMinutes FROM rooms";

/** The room with this id, or undefined when there is none. */
export function findRoom(db: Db, id: number): Room | undefined {
  return db.prepare(`${ROOMS} WHERE id = ?`).get(id) as Room | undefined;
}

/** Minutes since midnight for an opening or closing time on the half hour within 8:00–20:00, else null. */
function hourMinutes(t: unknown): number | null {
  const m = typeof t === "string" ? toMinutes(t) : null;
  return m !== null && m >= OPEN && m <= CLOSE ? m : null;
}

/** The room fields from a request body, or a message saying what's wrong. Hours left out keep `current`'s. */
function roomFields(body: RoomBody | undefined, current: Hours): ({ name: string; floor: number; capacity: number } & Hours) | string {
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const { floor, capacity, opens = current.opens, closes = current.closes, maxMinutes = current.maxMinutes } = body ?? {};
  if (!name || name.length > 60) return "A room needs a name of at most 60 characters.";
  if (!Number.isInteger(floor)) return "The floor must be a whole number.";
  if (!Number.isInteger(capacity) || (capacity as number) < 1) return "The capacity must be a whole number of at least 1.";
  const open = hourMinutes(opens);
  const close = hourMinutes(closes);
  if (open === null || close === null) return "Opening hours must be on the hour or half hour, between 8:00 and 20:00.";
  if (close <= open) return "The room must close after it opens.";
  if (maxMinutes !== null && (!Number.isInteger(maxMinutes) || (maxMinutes as number) < 30 || (maxMinutes as number) % 30 !== 0)) {
    return "The longest booking must be at least 30 minutes, in half-hour steps, or no limit.";
  }
  return { name, floor: floor as number, capacity: capacity as number, opens: toTime(open), closes: toTime(close), maxMinutes: maxMinutes as number | null };
}

export function registerRoomRoutes(app: FastifyInstance, db: Db): void {
  app.get("/api/rooms", async (req, reply) => {
    if (!requireUser(req, reply)) return reply;
    return db.prepare(`${ROOMS} ORDER BY name`).all();
  });

  app.get<{ Params: Params }>("/api/rooms/:id", async (req, reply) => {
    if (!requireUser(req, reply)) return reply;
    return findRoom(db, Number(req.params.id)) ?? reply.code(404).send({ error: "No such room." });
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
    const fields = roomFields(req.body, DEFAULT_HOURS);
    if (typeof fields === "string") return reply.code(400).send({ error: fields });
    const { lastInsertRowid } = db
      .prepare(
        `INSERT INTO rooms (name, floor, capacity, open_time, close_time, max_minutes)
         VALUES (@name, @floor, @capacity, @opens, @closes, @maxMinutes)`,
      )
      .run(fields);
    return reply.code(201).send(findRoom(db, Number(lastInsertRowid)));
  });

  app.put<{ Params: Params; Body: RoomBody }>("/api/rooms/:id", async (req, reply) => {
    if (!requireAdmin(req, reply)) return reply;
    const id = Number(req.params.id);
    const room = findRoom(db, id);
    if (!room) return reply.code(404).send({ error: "No such room." });
    const fields = roomFields(req.body, room);
    if (typeof fields === "string") return reply.code(400).send({ error: fields });
    db.prepare(
      `UPDATE rooms SET name = @name, floor = @floor, capacity = @capacity, open_time = @opens, close_time = @closes, max_minutes = @maxMinutes
       WHERE id = @id`,
    ).run({ ...fields, id });
    return findRoom(db, id);
  });

  app.delete<{ Params: Params }>("/api/rooms/:id", async (req, reply) => {
    if (!requireAdmin(req, reply)) return reply;
    const { changes } = db.prepare("DELETE FROM rooms WHERE id = ?").run(Number(req.params.id));
    return changes ? reply.code(204).send() : reply.code(404).send({ error: "No such room." });
  });
}
