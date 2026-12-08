import type { FastifyInstance } from "fastify";
import { requireAdmin, requireUser } from "../auth.js";
import type { Db } from "../db.js";
import { byStart, isDate, timeProblem, toMinutes } from "../time.js";

type RoomBody = { name?: unknown; floor?: unknown; capacity?: unknown };
type Params = { id: string };
type RoomRow = { id: number; name: string; floor: number; capacity: number };
type FreeSlot = { date: string; start: string; end: string };
type RoomFilter = { q?: string; minCapacity?: number; floor?: number; free?: FreeSlot };

/** The room fields from a request body, or a message saying what's wrong. */
function roomFields(body: RoomBody | undefined): { name: string; floor: number; capacity: number } | string {
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const { floor, capacity } = body ?? {};
  if (!name || name.length > 60) return "A room needs a name of at most 60 characters.";
  if (!Number.isInteger(floor)) return "The floor must be a whole number.";
  if (!Number.isInteger(capacity) || (capacity as number) < 1) return "The capacity must be a whole number of at least 1.";
  return { name, floor: floor as number, capacity: capacity as number };
}

/** The /api/rooms filters from the query string, or a message saying what's wrong. Every part is optional. */
function roomFilter(query: Record<string, unknown>): RoomFilter | string {
  const filter: RoomFilter = {};
  const q = typeof query.q === "string" ? query.q.trim() : "";
  if (q) filter.q = q.toLowerCase();

  if (query.minCapacity !== undefined && query.minCapacity !== "") {
    const n = Number(query.minCapacity);
    if (!Number.isInteger(n) || n < 1) return "Minimum capacity must be a whole number of at least 1.";
    filter.minCapacity = n;
  }
  if (query.floor !== undefined && query.floor !== "") {
    const n = Number(query.floor);
    if (!Number.isInteger(n)) return "Floor must be a whole number.";
    filter.floor = n;
  }

  const { date, start, end } = query;
  if ([date, start, end].some((v) => v !== undefined && v !== "")) {
    if (!isDate(date)) return "Give the free-between date as YYYY-MM-DD.";
    if (typeof start !== "string" || typeof end !== "string") return "Choose a start and an end time for 'free between'.";
    const problem = timeProblem({ start, end });
    if (problem) return problem;
    filter.free = { date, start, end };
  }
  return filter;
}

/**
 * Whether two same-day ranges overlap, compared on minutes since midnight: each must start before the
 * other ends, so ranges that merely touch (one ends when the other starts) do not overlap. Minutes, not
 * the raw "H:MM" strings, because the app's times are not zero-padded ("9:00" sorts after "10:00").
 */
function slotsOverlap(a: { start: string; end: string }, b: { start: string; end: string }): boolean {
  const as = toMinutes(a.start), ae = toMinutes(a.end), bs = toMinutes(b.start), be = toMinutes(b.end);
  if (as === null || ae === null || bs === null || be === null) return false;
  return as < be && bs < ae;
}

export function registerRoomRoutes(app: FastifyInstance, db: Db): void {
  const getRoom = db.prepare("SELECT id, name, floor, capacity FROM rooms WHERE id = ?");
  const bookingsOnDay = db.prepare("SELECT start_time AS start, end_time AS end FROM bookings WHERE room_id = ? AND date = ?");
  const isRoomFree = (roomId: number, free: FreeSlot): boolean =>
    !(bookingsOnDay.all(roomId, free.date) as { start: string; end: string }[]).some((b) => slotsOverlap(b, free));

  app.get("/api/rooms", async (req, reply) => {
    if (!requireUser(req, reply)) return reply;
    const parsed = roomFilter(req.query as Record<string, unknown>);
    if (typeof parsed === "string") return reply.code(400).send({ error: parsed });
    const { q, minCapacity, floor, free } = parsed;
    let rooms = db.prepare("SELECT id, name, floor, capacity FROM rooms ORDER BY name").all() as RoomRow[];
    if (q !== undefined) rooms = rooms.filter((r) => r.name.toLowerCase().includes(q));
    if (minCapacity !== undefined) rooms = rooms.filter((r) => r.capacity >= minCapacity);
    if (floor !== undefined) rooms = rooms.filter((r) => r.floor === floor);
    if (free !== undefined) rooms = rooms.filter((r) => isRoomFree(r.id, free));
    return rooms;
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
