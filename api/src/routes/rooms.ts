import type { FastifyInstance } from "fastify";
import { requireAdmin, requireUser } from "../auth.js";
import type { Db } from "../db.js";
import { CLOSE, type Hours, OPEN, byStart, isDate, parseHours, toTime } from "../time.js";

type RoomBody = { name?: unknown; floor?: unknown; capacity?: unknown; opens?: unknown; closes?: unknown; maxMinutes?: unknown };
type Params = { id: string };
type RoomFields = Hours & { name: string; floor: number; capacity: number };

const ROOM = "SELECT id, name, floor, capacity, opens, closes, max_minutes AS maxMinutes FROM rooms";
const NEW_ROOM: Hours = { opens: toTime(OPEN), closes: toTime(CLOSE), maxMinutes: null };

/** The room fields from a request body, or a message saying what's wrong. Hours left out keep `current`. */
function roomFields(body: RoomBody | undefined, current: Hours): RoomFields | string {
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const { floor, capacity } = body ?? {};
  if (!name || name.length > 60) return "A room needs a name of at most 60 characters.";
  if (!Number.isInteger(floor)) return "The floor must be a whole number.";
  if (!Number.isInteger(capacity) || (capacity as number) < 1) return "The capacity must be a whole number of at least 1.";
  const hours = parseHours({
    opens: body?.opens === undefined ? current.opens : body.opens,
    closes: body?.closes === undefined ? current.closes : body.closes,
    maxMinutes: body?.maxMinutes === undefined ? current.maxMinutes : body.maxMinutes,
  });
  if (typeof hours === "string") return hours;
  return { name, floor: floor as number, capacity: capacity as number, ...hours };
}

export function registerRoomRoutes(app: FastifyInstance, db: Db): void {
  const getRoom = db.prepare(`${ROOM} WHERE id = ?`);

  app.get("/api/rooms", async (req, reply) => {
    if (!requireUser(req, reply)) return reply;
    return db.prepare(`${ROOM} ORDER BY name`).all();
  });

  app.get<{ Params: Params }>("/api/rooms/:id", async (req, reply) => {
    if (!requireUser(req, reply)) return reply;
    return getRoom.get(Number(req.params.id)) ?? reply.code(404).send({ error: "No such room." });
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
    const fields = roomFields(req.body, NEW_ROOM);
    if (typeof fields === "string") return reply.code(400).send({ error: fields });
    const { lastInsertRowid } = db
      .prepare("INSERT INTO rooms (name, floor, capacity, opens, closes, max_minutes) VALUES (?, ?, ?, ?, ?, ?)")
      .run(fields.name, fields.floor, fields.capacity, fields.opens, fields.closes, fields.maxMinutes);
    return reply.code(201).send(getRoom.get(lastInsertRowid));
  });

  app.put<{ Params: Params; Body: RoomBody }>("/api/rooms/:id", async (req, reply) => {
    if (!requireAdmin(req, reply)) return reply;
    const current = getRoom.get(Number(req.params.id)) as Hours | undefined;
    if (!current) return reply.code(404).send({ error: "No such room." });
    const fields = roomFields(req.body, current);
    if (typeof fields === "string") return reply.code(400).send({ error: fields });
    db.prepare("UPDATE rooms SET name = ?, floor = ?, capacity = ?, opens = ?, closes = ?, max_minutes = ? WHERE id = ?")
      .run(fields.name, fields.floor, fields.capacity, fields.opens, fields.closes, fields.maxMinutes, Number(req.params.id));
    return getRoom.get(Number(req.params.id));
  });

  app.delete<{ Params: Params }>("/api/rooms/:id", async (req, reply) => {
    if (!requireAdmin(req, reply)) return reply;
    const { changes } = db.prepare("DELETE FROM rooms WHERE id = ?").run(Number(req.params.id));
    return changes ? reply.code(204).send() : reply.code(404).send({ error: "No such room." });
  });
}
