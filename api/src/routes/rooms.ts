import type { FastifyInstance } from "fastify";
import { requireAdmin, requireUser } from "../auth.js";
import type { Db } from "../db.js";
import { type Range, byStart, isDate, overlaps, timeProblem } from "../time.js";

type RoomBody = { name?: unknown; floor?: unknown; capacity?: unknown };
type Params = { id: string };

/** The room fields from a request body, or a message saying what's wrong. */
function roomFields(body: RoomBody | undefined): { name: string; floor: number; capacity: number } | string {
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const { floor, capacity } = body ?? {};
  if (!name || name.length > 60) return "A room needs a name of at most 60 characters.";
  if (!Number.isInteger(floor)) return "The floor must be a whole number.";
  if (!Number.isInteger(capacity) || (capacity as number) < 1) return "The capacity must be a whole number of at least 1.";
  return { name, floor: floor as number, capacity: capacity as number };
}

const FILTERS = ["name", "minCapacity", "floor", "date", "start", "end"] as const;
type Search = Partial<Record<(typeof FILTERS)[number], string | string[]>>;
type Room = { id: number; name: string; floor: number; capacity: number };

const WHOLE = /^-?\d+$/;

/** The rooms that match every filter given, or a message saying which filter can't be used. */
function findRooms(db: Db, query: Search): Room[] | string {
  if (FILTERS.some((k) => Array.isArray(query[k]))) return "Give each filter once.";
  const q = query as Partial<Record<keyof Search, string>>;
  if (q.minCapacity && !(WHOLE.test(q.minCapacity) && Number(q.minCapacity) >= 1)) return "The number of people must be a whole number of at least 1.";
  if (q.floor && !WHOLE.test(q.floor)) return "The floor must be a whole number.";
  const minCapacity = q.minCapacity ? Number(q.minCapacity) : null;
  const floor = q.floor ? Number(q.floor) : null;
  const slot = q.date || q.start || q.end ? { start: q.start ?? "", end: q.end ?? "" } : null;
  if (slot) {
    if (!slot.start || !slot.end || !isDate(q.date)) return "To find free rooms, choose a date, a start and an end time.";
    const problem = timeProblem(slot);
    if (problem) return problem;
  }

  const name = (q.name ?? "").trim().toLowerCase();
  const rooms = (db.prepare("SELECT id, name, floor, capacity FROM rooms ORDER BY name").all() as Room[]).filter(
    (r) => r.name.toLowerCase().includes(name) && (minCapacity === null || r.capacity >= minCapacity) && (floor === null || r.floor === floor),
  );
  if (!slot) return rooms;
  const sameDay = db.prepare("SELECT room_id AS roomId, start_time AS start, end_time AS end FROM bookings WHERE date = ?").all(q.date) as (Range & { roomId: number })[];
  const busy = new Set(sameDay.filter((b) => overlaps(b, slot)).map((b) => b.roomId));
  return rooms.filter((r) => !busy.has(r.id));
}

export function registerRoomRoutes(app: FastifyInstance, db: Db): void {
  const getRoom = db.prepare("SELECT id, name, floor, capacity FROM rooms WHERE id = ?");

  app.get<{ Querystring: Search }>("/api/rooms", async (req, reply) => {
    if (!requireUser(req, reply)) return reply;
    const rooms = findRooms(db, req.query);
    return typeof rooms === "string" ? reply.code(400).send({ error: rooms }) : rooms;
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
    const fields = roomFields(req.body);
    if (typeof fields === "string") return reply.code(400).send({ error: fields });
    const { lastInsertRowid } = db.prepare("INSERT INTO rooms (name, floor, capacity) VALUES (?, ?, ?)").run(fields.name, fields.floor, fields.capacity);
    return reply.code(201).send(getRoom.get(lastInsertRowid));
  });

  app.put<{ Params: Params; Body: RoomBody }>("/api/rooms/:id", async (req, reply) => {
    if (!requireAdmin(req, reply)) return reply;
    const fields = roomFields(req.body);
    if (typeof fields === "string") return reply.code(400).send({ error: fields });
    const { changes } = db
      .prepare("UPDATE rooms SET name = ?, floor = ?, capacity = ? WHERE id = ?")
      .run(fields.name, fields.floor, fields.capacity, Number(req.params.id));
    return changes ? getRoom.get(Number(req.params.id)) : reply.code(404).send({ error: "No such room." });
  });

  app.delete<{ Params: Params }>("/api/rooms/:id", async (req, reply) => {
    if (!requireAdmin(req, reply)) return reply;
    const { changes } = db.prepare("DELETE FROM rooms WHERE id = ?").run(Number(req.params.id));
    return changes ? reply.code(204).send() : reply.code(404).send({ error: "No such room." });
  });
}
