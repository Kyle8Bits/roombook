import type { FastifyInstance } from "fastify";
import { requireAdmin, requireUser } from "../auth.js";
import type { Db } from "../db.js";
import { CLOSE, type Hours, LONGEST, OPEN, byStart, isDate, toMinutes, toTime } from "../time.js";

type RoomBody = { name?: unknown; floor?: unknown; capacity?: unknown; openTime?: unknown; closeTime?: unknown; maxMinutes?: unknown };
type Params = { id: string };
type RoomRow = { id: number; name: string; floor: number; capacity: number; open: number; close: number; maxMinutes: number | null };

export const ROOM = "SELECT id, name, floor, capacity, open_minutes AS open, close_minutes AS close, max_minutes AS maxMinutes FROM rooms";

/** A room as the API returns it: hours as "H:MM". */
function toRoom({ open, close, ...room }: RoomRow) {
  return { ...room, openTime: toTime(open), closeTime: toTime(close) };
}

const DEFAULT_HOURS: Hours = { open: OPEN, close: CLOSE, maxMinutes: null };

/** The room fields from a request body, or a message saying what's wrong. Hours left out keep `current`. */
function roomFields(body: RoomBody | undefined, current: Hours): ({ name: string; floor: number; capacity: number } & Hours) | string {
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const { floor, capacity, openTime, closeTime, maxMinutes } = body ?? {};
  if (!name || name.length > 60) return "A room needs a name of at most 60 characters.";
  if (!Number.isInteger(floor)) return "The floor must be a whole number.";
  if (!Number.isInteger(capacity) || (capacity as number) < 1) return "The capacity must be a whole number of at least 1.";
  const open = openTime === undefined ? current.open : typeof openTime === "string" ? toMinutes(openTime) : null;
  const close = closeTime === undefined ? current.close : typeof closeTime === "string" ? toMinutes(closeTime) : null;
  if (open === null || close === null || open < OPEN || close > CLOSE) return "Opening and closing times must be on the hour or half hour between 8:00 and 20:00.";
  if (close <= open) return "The room must open before it closes.";
  const max = maxMinutes === undefined ? current.maxMinutes : maxMinutes;
  if (max !== null && (!Number.isInteger(max) || (max as number) < 30 || (max as number) > LONGEST || (max as number) % 30 !== 0)) {
    return "The longest booking must be whole half hours, up to 12 hours, or no limit.";
  }
  return { name, floor: floor as number, capacity: capacity as number, open, close, maxMinutes: max as number | null };
}

export function registerRoomRoutes(app: FastifyInstance, db: Db): void {
  const getRoom = (id: number | bigint) => {
    const row = db.prepare(`${ROOM} WHERE id = ?`).get(id) as RoomRow | undefined;
    return row && toRoom(row);
  };

  app.get("/api/rooms", async (req, reply) => {
    if (!requireUser(req, reply)) return reply;
    return (db.prepare(`${ROOM} ORDER BY name`).all() as RoomRow[]).map(toRoom);
  });

  app.get<{ Params: Params }>("/api/rooms/:id", async (req, reply) => {
    if (!requireUser(req, reply)) return reply;
    return getRoom(Number(req.params.id)) ?? reply.code(404).send({ error: "No such room." });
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
      .prepare("INSERT INTO rooms (name, floor, capacity, open_minutes, close_minutes, max_minutes) VALUES (?, ?, ?, ?, ?, ?)")
      .run(fields.name, fields.floor, fields.capacity, fields.open, fields.close, fields.maxMinutes);
    return reply.code(201).send(getRoom(lastInsertRowid));
  });

  app.put<{ Params: Params; Body: RoomBody }>("/api/rooms/:id", async (req, reply) => {
    if (!requireAdmin(req, reply)) return reply;
    const id = Number(req.params.id);
    const current = db.prepare(`${ROOM} WHERE id = ?`).get(id) as RoomRow | undefined;
    if (!current) return reply.code(404).send({ error: "No such room." });
    const fields = roomFields(req.body, current);
    if (typeof fields === "string") return reply.code(400).send({ error: fields });
    db.prepare("UPDATE rooms SET name = ?, floor = ?, capacity = ?, open_minutes = ?, close_minutes = ?, max_minutes = ? WHERE id = ?")
      .run(fields.name, fields.floor, fields.capacity, fields.open, fields.close, fields.maxMinutes, id);
    return getRoom(id);
  });

  app.delete<{ Params: Params }>("/api/rooms/:id", async (req, reply) => {
    if (!requireAdmin(req, reply)) return reply;
    const { changes } = db.prepare("DELETE FROM rooms WHERE id = ?").run(Number(req.params.id));
    return changes ? reply.code(204).send() : reply.code(404).send({ error: "No such room." });
  });
}
