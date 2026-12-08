import type { FastifyInstance } from "fastify";
import { requireAdmin, requireUser } from "../auth.js";
import type { Db } from "../db.js";
import { type Range, byStart, isDate, timeProblem, toMinutes } from "../time.js";

type RoomBody = { name?: unknown; floor?: unknown; capacity?: unknown };
type Params = { id: string };
type RoomQuery = { name?: string; minCapacity?: string; floor?: string; date?: string; start?: string; end?: string };

/** The room fields from a request body, or a message saying what's wrong. */
function roomFields(body: RoomBody | undefined): { name: string; floor: number; capacity: number } | string {
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const { floor, capacity } = body ?? {};
  if (!name || name.length > 60) return "A room needs a name of at most 60 characters.";
  if (!Number.isInteger(floor)) return "The floor must be a whole number.";
  if (!Number.isInteger(capacity) || (capacity as number) < 1) return "The capacity must be a whole number of at least 1.";
  return { name, floor: floor as number, capacity: capacity as number };
}

/** A query param as a whole number, null when it's absent/blank, or "invalid" when it isn't a whole number. */
function intParam(v: unknown): number | null | "invalid" {
  if (v === undefined || v === "" || (typeof v === "string" && v.trim() === "")) return null;
  if (typeof v !== "string" || !/^-?\d+$/.test(v.trim())) return "invalid";
  return Number(v.trim());
}

/**
 * A real calendar date as "YYYY-MM-DD". Stricter than `isDate`, which accepts rolled-over values such as
 * 2026-02-30 (V8's Date.parse turns it into 2026-03-02); the free-between filter rejects those.
 */
function isCalendarDate(v: unknown): v is string {
  if (typeof v !== "string") return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  const [y, mo, da] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, da));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === da;
}

/**
 * Whether two ranges on the same day overlap, comparing by minutes so the 9:xx/10:xx boundary is correct
 * (times are stored unpadded, e.g. "9:30", so a string compare would be wrong). Touching ranges don't overlap.
 * An unparseable stored time is treated as overlapping, so a room is never shown as free when we can't tell.
 */
function minutesOverlap(a: Range, b: Range): boolean {
  const as = toMinutes(a.start);
  const ae = toMinutes(a.end);
  const bs = toMinutes(b.start);
  const be = toMinutes(b.end);
  if (as === null || ae === null || bs === null || be === null) return true;
  return as < be && bs < ae;
}

export function registerRoomRoutes(app: FastifyInstance, db: Db): void {
  const getRoom = db.prepare("SELECT id, name, floor, capacity FROM rooms WHERE id = ?");

  app.get<{ Querystring: RoomQuery }>("/api/rooms", async (req, reply) => {
    if (!requireUser(req, reply)) return reply;
    const q = req.query;

    // Minimum capacity and floor narrow the list in SQL; filters combine (AND). Name is matched below.
    const where: string[] = [];
    const args: (string | number)[] = [];
    const minCapacity = intParam(q.minCapacity);
    if (minCapacity === "invalid" || (typeof minCapacity === "number" && minCapacity < 1)) {
      return reply.code(400).send({ error: "Minimum capacity must be a whole number of at least 1." });
    }
    if (minCapacity !== null) {
      where.push("capacity >= ?");
      args.push(minCapacity);
    }
    const floor = intParam(q.floor);
    if (floor === "invalid") return reply.code(400).send({ error: "Floor must be a whole number." });
    if (floor !== null) {
      where.push("floor = ?");
      args.push(floor);
    }
    const sql = `SELECT id, name, floor, capacity FROM rooms${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY name`;
    let rooms = db.prepare(sql).all(...args) as { id: number; name: string; floor: number; capacity: number }[];

    // Name: case-insensitive substring, matched in JS so Unicode letters (accented, non-Latin) fold too
    // (SQLite's lower() folds ASCII only).
    const name = typeof q.name === "string" ? q.name.trim() : "";
    if (name) {
      const needle = name.toLowerCase();
      rooms = rooms.filter((r) => r.name.toLowerCase().includes(needle));
    }

    // "Free between": a date with a start and an end keeps only rooms with no booking overlapping that slot.
    if (q.date !== undefined || q.start !== undefined || q.end !== undefined) {
      if (!isCalendarDate(q.date) || typeof q.start !== "string" || typeof q.end !== "string") {
        return reply.code(400).send({ error: "To find free rooms, choose a date, a start time and an end time." });
      }
      const problem = timeProblem({ start: q.start, end: q.end });
      if (problem) return reply.code(400).send({ error: problem });
      const slot: Range = { start: q.start, end: q.end };
      const dayBookings = db
        .prepare("SELECT room_id AS roomId, start_time AS start, end_time AS end FROM bookings WHERE date = ?")
        .all(q.date) as (Range & { roomId: number })[];
      const busy = new Set(dayBookings.filter((b) => minutesOverlap(b, slot)).map((b) => b.roomId));
      rooms = rooms.filter((r) => !busy.has(r.id));
    }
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
