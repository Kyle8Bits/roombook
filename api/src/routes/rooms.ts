import type { FastifyInstance } from "fastify";
import { requireAdmin, requireUser } from "../auth.js";
import type { Db } from "../db.js";
import { type Range, byStart, isDate, overlaps, timeProblem } from "../time.js";

type RoomBody = { name?: unknown; floor?: unknown; capacity?: unknown };
type Params = { id: string };
type Room = { id: number; name: string; floor: number; capacity: number };
const FIND_KEYS = ["q", "minCapacity", "floor", "date", "start", "end"] as const;
type FindQuery = Partial<Record<(typeof FIND_KEYS)[number], string | string[]>>;
type Filters = { q: string; minCapacity: number | null; floor: number | null; slot: (Range & { date: string }) | null };

/** "a", "a and b", "a, b and c". */
const listed = (parts: string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0]);

/** The room fields from a request body, or a message saying what's wrong. */
function roomFields(body: RoomBody | undefined): { name: string; floor: number; capacity: number } | string {
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const { floor, capacity } = body ?? {};
  if (!name || name.length > 60) return "A room needs a name of at most 60 characters.";
  if (!Number.isInteger(floor)) return "The floor must be a whole number.";
  if (!Number.isInteger(capacity) || (capacity as number) < 1) return "The capacity must be a whole number of at least 1.";
  return { name, floor: floor as number, capacity: capacity as number };
}

/** The room filters from a query string, or a message saying what's wrong. Empty values mean "not given". */
function findFilters(query: FindQuery): Filters | string {
  if (FIND_KEYS.some((k) => Array.isArray(query[k]))) return "Give each filter once.";
  const [q, minCapacity, floor, date, start, end] = FIND_KEYS.map((k) => (typeof query[k] === "string" ? (query[k] as string).trim() : ""));
  if (minCapacity && !(/^\d+$/.test(minCapacity) && Number(minCapacity) >= 1)) return "The minimum capacity must be a whole number of at least 1.";
  if (floor && !/^-?\d+$/.test(floor)) return "The floor must be a whole number.";
  let slot: Filters["slot"] = null;
  if (date || start || end) {
    const missing = [!date && "a date", !start && "a start time", !end && "an end time"].filter((m): m is string => !!m);
    if (missing.length) return `To find free rooms, also give ${listed(missing)}.`;
    if (!isDate(date)) return "Give the date as YYYY-MM-DD.";
    const problem = timeProblem({ start, end });
    if (problem) return problem;
    slot = { date, start, end };
  }
  return { q: q.toLocaleLowerCase(), minCapacity: minCapacity ? Number(minCapacity) : null, floor: floor ? Number(floor) : null, slot };
}

export function registerRoomRoutes(app: FastifyInstance, db: Db): void {
  const getRoom = db.prepare("SELECT id, name, floor, capacity FROM rooms WHERE id = ?");

  // Every room, or only those passing each given filter: name contains q (any case), capacity at least
  // minCapacity, on floor, and no booking on date overlapping start-end (touching bookings are fine).
  app.get<{ Querystring: FindQuery }>("/api/rooms", async (req, reply) => {
    if (!requireUser(req, reply)) return reply;
    const filters = findFilters(req.query);
    if (typeof filters === "string") return reply.code(400).send({ error: filters });
    const { q, minCapacity, floor, slot } = filters;
    const busy = new Set<number>();
    if (slot) {
      const sameDay = db.prepare("SELECT room_id AS roomId, start_time AS start, end_time AS end FROM bookings WHERE date = ?").all(slot.date) as (Range & {
        roomId: number;
      })[];
      for (const b of sameDay) if (overlaps(b, slot)) busy.add(b.roomId);
    }
    const rooms = db.prepare("SELECT id, name, floor, capacity FROM rooms ORDER BY name").all() as Room[];
    return rooms.filter(
      (r) =>
        r.name.toLocaleLowerCase().includes(q) &&
        (minCapacity === null || r.capacity >= minCapacity) &&
        (floor === null || r.floor === floor) &&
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
