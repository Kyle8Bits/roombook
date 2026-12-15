import type { FastifyInstance } from "fastify";
import { requireAdmin, requireUser } from "../auth.js";
import type { Db } from "../db.js";
import { type Range, byStart, isDate, timeProblem, toMinutes } from "../time.js";

type RoomBody = { name?: unknown; floor?: unknown; capacity?: unknown };
type Params = { id: string };
type Search = { name?: string; minCapacity?: string; floor?: string; date?: string; start?: string; end?: string };
type Room = { id: number; name: string; floor: number; capacity: number };

const wholeNumber = (v: string | undefined) => (v === undefined || v === "" ? null : /^-?\d+$/.test(v) ? Number(v) : NaN);

/** The rooms that match every filter given, or a message saying which filter can't be used. */
function findRooms(db: Db, q: Search): Room[] | string {
  const minCapacity = wholeNumber(q.minCapacity);
  const floor = wholeNumber(q.floor);
  if (Number.isNaN(minCapacity)) return "The minimum capacity must be a whole number.";
  if (Number.isNaN(floor)) return "The floor must be a whole number.";
  const slot = [q.date, q.start, q.end].some(Boolean) ? { date: q.date, start: q.start ?? "", end: q.end ?? "" } : null;
  if (slot) {
    if (!slot.start || !slot.end || !isDate(slot.date)) return "To find free rooms, choose a date, a start and an end time.";
    const problem = timeProblem(slot);
    if (problem) return problem;
  }

  const name = (q.name ?? "").trim().toLowerCase();
  let rooms = (db.prepare("SELECT id, name, floor, capacity FROM rooms ORDER BY name").all() as Room[]).filter(
    (r) => r.name.toLowerCase().includes(name) && (minCapacity === null || r.capacity >= minCapacity) && (floor === null || r.floor === floor),
  );
  if (slot) {
    // Compare in minutes: "9:00" and "10:00" don't sort as strings.
    const s = toMinutes(slot.start) as number;
    const e = toMinutes(slot.end) as number;
    const busy = new Set(
      (db.prepare("SELECT room_id AS roomId, start_time AS start, end_time AS end FROM bookings WHERE date = ?").all(slot.date) as (Range & { roomId: number })[])
        .filter((b) => (toMinutes(b.start) as number) < e && s < (toMinutes(b.end) as number))
        .map((b) => b.roomId),
    );
    rooms = rooms.filter((r) => !busy.has(r.id));
  }
  return rooms;
}

/** The room fields from a request body, or a message saying what's wrong. */
function roomFields(body: RoomBody | undefined): { name: string; floor: number; capacity: number } | string {
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const { floor, capacity } = body ?? {};
  if (!name || name.length > 60) return "A room needs a name of at most 60 characters.";
  if (!Number.isInteger(floor)) return "The floor must be a whole number.";
  if (!Number.isInteger(capacity) || (capacity as number) < 1) return "The capacity must be a whole number of at least 1.";
  return { name, floor: floor as number, capacity: capacity as number };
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
