import type { FastifyInstance } from "fastify";
import { requireAdmin, requireUser } from "../auth.js";
import type { Db } from "../db.js";
import { type Range, byStart, isDate, timeProblem, toMinutes } from "../time.js";

type RoomBody = { name?: unknown; floor?: unknown; capacity?: unknown };
type Params = { id: string };
type Room = { id: number; name: string; floor: number; capacity: number };
type FilterQuery = Partial<Record<"q" | "minCapacity" | "floor" | "date" | "start" | "end", string | string[]>>;
type Filters = { q: string; minCapacity?: number; floor?: number; free?: Range & { date: string } };

/** The room fields from a request body, or a message saying what's wrong. */
function roomFields(body: RoomBody | undefined): { name: string; floor: number; capacity: number } | string {
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const { floor, capacity } = body ?? {};
  if (!name || name.length > 60) return "A room needs a name of at most 60 characters.";
  if (!Number.isInteger(floor)) return "The floor must be a whole number.";
  if (!Number.isInteger(capacity) || (capacity as number) < 1) return "The capacity must be a whole number of at least 1.";
  return { name, floor: floor as number, capacity: capacity as number };
}

/** The rooms list's filters from the query string (empty values are ignored), or a message saying what's wrong. */
function roomFilters(query: FilterQuery): Filters | string {
  // A repeated key arrives as an array.
  if (Object.values(query).some(Array.isArray)) return "Give each filter once.";
  const { q = "", minCapacity, floor, date, start, end } = query as Partial<Record<keyof FilterQuery, string>>;
  const filters: Filters = { q: q.trim().toLowerCase() };
  if (minCapacity) {
    if (!/^\d+$/.test(minCapacity) || Number(minCapacity) < 1) return "The minimum capacity must be a whole number of at least 1.";
    filters.minCapacity = Number(minCapacity);
  }
  if (floor) {
    if (!/^-?\d+$/.test(floor)) return "The floor must be a whole number.";
    filters.floor = Number(floor);
  }
  if (date || start || end) {
    if (!date || !start || !end) return "To find free rooms, give a date, a start and an end time.";
    if (!isDate(date)) return "Give the date as YYYY-MM-DD.";
    const problem = timeProblem({ start, end });
    if (problem) return problem;
    filters.free = { date, start, end };
  }
  return filters;
}

export function registerRoomRoutes(app: FastifyInstance, db: Db): void {
  const getRoom = db.prepare("SELECT id, name, floor, capacity FROM rooms WHERE id = ?");

  app.get<{ Querystring: FilterQuery }>("/api/rooms", async (req, reply) => {
    if (!requireUser(req, reply)) return reply;
    const filters = roomFilters(req.query);
    if (typeof filters === "string") return reply.code(400).send({ error: filters });
    const { q, minCapacity, floor, free } = filters;
    const busy = new Set<number>();
    if (free) {
      const sameDay = db
        .prepare("SELECT room_id AS roomId, start_time AS start, end_time AS end FROM bookings WHERE date = ?")
        .all(free.date) as (Range & { roomId: number })[];
      // Not overlaps() from time.ts: it compares "H:MM" as text, and "9:00" sorts after "10:00".
      const minutes = (t: string) => toMinutes(t) ?? 0;
      for (const b of sameDay) {
        if (minutes(b.start) < minutes(free.end) && minutes(free.start) < minutes(b.end)) busy.add(b.roomId);
      }
    }
    const rooms = db.prepare("SELECT id, name, floor, capacity FROM rooms ORDER BY name").all() as Room[];
    return rooms.filter(
      (r) =>
        r.name.toLowerCase().includes(q) &&
        (minCapacity === undefined || r.capacity >= minCapacity) &&
        (floor === undefined || r.floor === floor) &&
        !busy.has(r.id),
    );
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
