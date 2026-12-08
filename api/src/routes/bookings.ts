import { randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { requireAdmin, requireUser } from "../auth.js";
import type { Db } from "../db.js";
import { type Range, byStart, isDate, overlaps, timeProblem, weeklyDates } from "../time.js";

type BookingBody = { roomId?: unknown; date?: unknown; start?: unknown; end?: unknown; repeatWeeks?: unknown };
type Listed = Range & { date: string };

/** A weekly repeat runs for between MIN_WEEKS and MAX_WEEKS occurrences (the first week included). */
const MIN_WEEKS = 2;
const MAX_WEEKS = 8;

const LIST = `SELECT b.id, b.room_id AS roomId, r.name AS roomName, b.date, b.start_time AS start, b.end_time AS end,
                     b.user_id AS userId, u.name AS userName, u.email AS userEmail,
                     b.series_id AS seriesId, b.cancelled_at AS cancelledAt
              FROM bookings b JOIN rooms r ON r.id = b.room_id JOIN users u ON u.id = b.user_id`;

function byDateAndStart(a: Listed, b: Listed): number {
  return a.date.localeCompare(b.date) || byStart(a, b);
}

export function registerBookingRoutes(app: FastifyInstance, db: Db): void {
  app.post<{ Body: BookingBody }>("/api/bookings", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return reply;
    const { roomId, date, start, end, repeatWeeks } = req.body ?? {};
    if (!Number.isInteger(roomId) || !db.prepare("SELECT 1 FROM rooms WHERE id = ?").get(roomId)) {
      return reply.code(400).send({ error: "Choose a room." });
    }
    if (!isDate(date)) return reply.code(400).send({ error: "Choose a date." });
    if (typeof start !== "string" || typeof end !== "string") return reply.code(400).send({ error: "Choose a start and an end time." });
    const problem = timeProblem({ start, end });
    if (problem) return reply.code(400).send({ error: problem });

    // No repeat → a single booking. Otherwise a weekly series of 2–8 occurrences.
    let count = 1;
    let seriesId: string | null = null;
    if (repeatWeeks !== undefined && repeatWeeks !== null) {
      if (!Number.isInteger(repeatWeeks) || (repeatWeeks as number) < MIN_WEEKS || (repeatWeeks as number) > MAX_WEEKS) {
        return reply.code(400).send({ error: `Repeat weekly for between ${MIN_WEEKS} and ${MAX_WEEKS} weeks.` });
      }
      count = repeatWeeks as number;
      seriesId = randomBytes(9).toString("base64url");
    }
    const dates = weeklyDates(date, count);

    // A week clashes when an active (not cancelled) booking of the same room overlaps it that day.
    const active = db
      .prepare("SELECT date, start_time AS start, end_time AS end FROM bookings WHERE room_id = ? AND cancelled_at IS NULL")
      .all(roomId) as Listed[];
    if (count === 1) {
      const clash = active.find((b) => b.date === dates[0] && overlaps(b, { start, end }));
      if (clash) return reply.code(409).send({ error: `That room is already booked from ${clash.start} to ${clash.end}.` });
    } else {
      const clashing = dates.filter((d) => active.some((b) => b.date === d && overlaps(b, { start, end })));
      if (clashing.length) return reply.code(409).send({ error: `That room is already booked on ${clashing.join(", ")}. Nothing was booked.` });
    }

    // All weeks are free: book them all, or none. One series shares one series_id.
    const insert = db.prepare("INSERT INTO bookings (room_id, user_id, date, start_time, end_time, series_id) VALUES (?, ?, ?, ?, ?, ?)");
    const ids = db.transaction(() => dates.map((d) => Number(insert.run(roomId, user.id, d, start, end, seriesId).lastInsertRowid)))();
    const get = db.prepare(`${LIST} WHERE b.id = ?`);
    // Always a list (length 1 for a single booking); one shape for callers to read.
    return reply.code(201).send(ids.map((id) => get.get(id)));
  });

  app.get("/api/bookings/mine", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return reply;
    // Every row the member still has: active bookings, plus ones an admin cancelled (kept so they see it).
    return (db.prepare(`${LIST} WHERE b.user_id = ?`).all(user.id) as Listed[]).sort(byDateAndStart);
  });

  app.get("/api/bookings", async (req, reply) => {
    if (!requireAdmin(req, reply)) return reply;
    return (db.prepare(`${LIST} WHERE b.cancelled_at IS NULL`).all() as Listed[]).sort(byDateAndStart);
  });

  app.delete<{ Params: { id: string } }>("/api/bookings/:id", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return reply;
    const booking = db.prepare("SELECT user_id AS userId, cancelled_at AS cancelledAt FROM bookings WHERE id = ?").get(Number(req.params.id)) as
      | { userId: number; cancelledAt: string | null }
      | undefined;
    if (!booking || booking.cancelledAt) return reply.code(404).send({ error: "No such booking." });
    if (!mayCancel(booking.userId, user)) return reply.code(403).send({ error: "You can only cancel your own bookings." });
    cancel(db, user, booking.userId, "id", Number(req.params.id));
    return reply.code(204).send();
  });

  app.delete<{ Params: { seriesId: string } }>("/api/bookings/series/:seriesId", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return reply;
    const rows = db.prepare("SELECT user_id AS userId FROM bookings WHERE series_id = ? AND cancelled_at IS NULL").all(req.params.seriesId) as {
      userId: number;
    }[];
    if (!rows.length) return reply.code(404).send({ error: "No such series." });
    if (!mayCancel(rows[0].userId, user)) return reply.code(403).send({ error: "You can only cancel your own bookings." });
    cancel(db, user, rows[0].userId, "series", req.params.seriesId);
    return reply.code(204).send();
  });
}

/** The owner may cancel their own bookings; an admin may cancel anyone's. */
function mayCancel(ownerId: number, user: { id: number; role: string }): boolean {
  return ownerId === user.id || user.role === "admin";
}

/** Cancel a single booking (by id) or a whole series: the owner's own cancellation deletes the rows,
 *  an admin cancelling someone else's keeps them marked cancelled so the member still sees it. */
function cancel(db: Db, user: { id: number }, ownerId: number, scope: "id" | "series", value: number | string): void {
  const where = scope === "id" ? "id = ?" : "series_id = ? AND cancelled_at IS NULL";
  if (ownerId === user.id) {
    db.prepare(`DELETE FROM bookings WHERE ${where}`).run(value);
  } else {
    db.prepare(`UPDATE bookings SET cancelled_at = ?, cancelled_by = ? WHERE ${where}`).run(new Date().toISOString(), user.id, value);
  }
}
