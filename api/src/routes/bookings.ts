import type { FastifyInstance } from "fastify";
import { requireAdmin, requireUser } from "../auth.js";
import type { Db } from "../db.js";
import { type Hours, type Range, breaksRule, byStart, duration, isDate, misfit, now, overlaps, timeProblem, toTime } from "../time.js";
import { ROOM, type RoomRow } from "./rooms.js";

type BookingBody = { roomId?: unknown; date?: unknown; start?: unknown; end?: unknown };
type Listed = Range & { date: string };

const COLUMNS = `b.id, b.room_id AS roomId, r.name AS roomName, b.date, b.start_time AS start, b.end_time AS end,
                 b.user_id AS userId, u.name AS userName, u.email AS userEmail`;
const FROM = "FROM bookings b JOIN rooms r ON r.id = b.room_id JOIN users u ON u.id = b.user_id";
const LIST = `SELECT ${COLUMNS} ${FROM}`;
/** LIST with the booked room's rules, for All bookings. */
const LIST_WITH_RULES = `SELECT ${COLUMNS}, r.opens, r.closes, r.max_minutes AS maxMinutes ${FROM}`;

function byDateAndStart(a: Listed, b: Listed): number {
  return a.date.localeCompare(b.date) || byStart(a, b);
}

export function registerBookingRoutes(app: FastifyInstance, db: Db): void {
  app.post<{ Body: BookingBody }>("/api/bookings", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return reply;
    const { roomId, date, start, end } = req.body ?? {};
    const room = Number.isInteger(roomId) ? (db.prepare(`${ROOM} WHERE id = ?`).get(roomId) as RoomRow | undefined) : undefined;
    if (!room) return reply.code(400).send({ error: "Choose a room." });
    if (!isDate(date)) return reply.code(400).send({ error: "Choose a date." });
    if (typeof start !== "string" || typeof end !== "string") return reply.code(400).send({ error: "Choose a start and an end time." });
    const problem = timeProblem({ start, end });
    if (problem) return reply.code(400).send({ error: problem });
    const broken = breaksRule({ start, end }, room);
    if (broken === "hours") return reply.code(400).send({ error: `${room.name} is open ${toTime(room.opens)}–${toTime(room.closes)}.` });
    if (broken === "limit") return reply.code(400).send({ error: `${room.name} can be booked for at most ${duration(room.maxMinutes!)}.` });

    const sameDay = db
      .prepare("SELECT start_time AS start, end_time AS end FROM bookings WHERE room_id = ? AND date = ?")
      .all(roomId, date) as Range[];
    const clash = sameDay.find((b) => overlaps(b, { start, end }));
    if (clash) return reply.code(409).send({ error: `That room is already booked from ${clash.start} to ${clash.end}.` });

    const { lastInsertRowid } = db
      .prepare("INSERT INTO bookings (room_id, user_id, date, start_time, end_time) VALUES (?, ?, ?, ?, ?)")
      .run(roomId, user.id, date, start, end);
    return reply.code(201).send(db.prepare(`${LIST} WHERE b.id = ?`).get(lastInsertRowid));
  });

  app.get("/api/bookings/mine", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return reply;
    return (db.prepare(`${LIST} WHERE b.user_id = ?`).all(user.id) as Listed[]).sort(byDateAndStart);
  });

  app.get("/api/bookings", async (req, reply) => {
    if (!requireAdmin(req, reply)) return reply;
    const at = now();
    return (db.prepare(LIST_WITH_RULES).all() as (Listed & Hours)[])
      .sort(byDateAndStart)
      .map(({ opens, closes, maxMinutes, ...b }) => ({
        ...b,
        misfit: misfit(b, { opens, closes, maxMinutes }, at),
        roomMaxMinutes: maxMinutes,
      }));
  });

  app.delete<{ Params: { id: string } }>("/api/bookings/:id", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return reply;
    const booking = db.prepare("SELECT user_id AS userId FROM bookings WHERE id = ?").get(Number(req.params.id)) as
      | { userId: number }
      | undefined;
    if (!booking) return reply.code(404).send({ error: "No such booking." });
    if (booking.userId !== user.id && user.role !== "admin") {
      return reply.code(403).send({ error: "You can only cancel your own bookings." });
    }
    db.prepare("DELETE FROM bookings WHERE id = ?").run(Number(req.params.id));
    return reply.code(204).send();
  });
}
