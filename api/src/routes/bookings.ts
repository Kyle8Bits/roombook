import type { FastifyInstance, FastifyReply } from "fastify";
import { type User, requireAdmin, requireUser } from "../auth.js";
import type { Db } from "../db.js";
import { type Range, addDays, byStart, isDate, overlaps, timeProblem } from "../time.js";

type BookingBody = { roomId?: unknown; date?: unknown; start?: unknown; end?: unknown; repeatWeeks?: unknown };
type Listed = Range & { date: string };

const MIN_WEEKS = 2;
const MAX_WEEKS = 8;

/** Bookings that hold their room: everything except those an admin cancelled. */
export const ACTIVE = "b.cancelled_by_admin_at IS NULL";

const LIST = `SELECT b.id, b.room_id AS roomId, r.name AS roomName, b.date, b.start_time AS start, b.end_time AS end,
                     b.user_id AS userId, u.name AS userName, u.email AS userEmail, b.series_id AS seriesId,
                     b.cancelled_by_admin_at IS NOT NULL AS cancelledByAdmin
              FROM bookings b JOIN rooms r ON r.id = b.room_id JOIN users u ON u.id = b.user_id`;

function byDateAndStart(a: Listed, b: Listed): number {
  return a.date.localeCompare(b.date) || byStart(a, b);
}

function listed(db: Db, where: string, ...params: unknown[]): Listed[] {
  const rows = db.prepare(`${LIST} WHERE ${where}`).all(...params) as (Listed & { cancelledByAdmin: number })[];
  return rows.map((b) => ({ ...b, cancelledByAdmin: b.cancelledByAdmin === 1 })).sort(byDateAndStart);
}

function clashMessage(clashes: Listed[]): string {
  const dates = clashes.map((c) => `${c.date} (${c.start}–${c.end})`);
  const list = dates.length === 1 ? dates[0] : `${dates.slice(0, -1).join(", ")} and ${dates[dates.length - 1]}`;
  return `Nothing was booked. The room is already booked on ${list}.`;
}

/**
 * How `user` cancels a booking owned by `ownerId`, or null after replying 403. Owners delete their own; an admin
 * cancelling someone else's marks it, so its owner still sees it and that an admin cancelled it.
 */
function requireCancel(user: User, ownerId: number, reply: FastifyReply): "delete" | "mark" | null {
  if (ownerId === user.id) return "delete";
  if (user.role === "admin") return "mark";
  reply.code(403).send({ error: "You can only cancel your own bookings." });
  return null;
}

export function registerBookingRoutes(app: FastifyInstance, db: Db): void {
  const sameDay = db.prepare(`SELECT b.start_time AS start, b.end_time AS end FROM bookings b WHERE b.room_id = ? AND b.date = ? AND ${ACTIVE}`);
  const insert = db.prepare("INSERT INTO bookings (room_id, user_id, date, start_time, end_time, series_id) VALUES (?, ?, ?, ?, ?, ?)");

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
    const repeats = repeatWeeks !== undefined;
    const weeks = repeats ? repeatWeeks : 1;
    if (repeats && !(typeof weeks === "number" && Number.isInteger(weeks) && weeks >= MIN_WEEKS && weeks <= MAX_WEEKS)) {
      return reply.code(400).send({ error: `Repeat for ${MIN_WEEKS} to ${MAX_WEEKS} weeks.` });
    }
    const dates = Array.from({ length: weeks as number }, (_, week) => addDays(date, 7 * week));

    // Check and insert in one transaction so a clash in any week books nothing.
    const result = db.transaction((): { clashes: Listed[] } | { seriesId: number | null; firstId: number } => {
      const clashes = dates.flatMap((d) => {
        const clash = (sameDay.all(roomId, d) as Range[]).find((b) => overlaps(b, { start, end }));
        return clash ? [{ ...clash, date: d }] : [];
      });
      if (clashes.length) return { clashes };
      const seriesId = repeats ? Number(db.prepare("INSERT INTO booking_series (user_id) VALUES (?)").run(user.id).lastInsertRowid) : null;
      const [firstId] = dates.map((d) => Number(insert.run(roomId, user.id, d, start, end, seriesId).lastInsertRowid));
      return { seriesId, firstId };
    })();

    if ("clashes" in result) {
      const [clash] = result.clashes;
      return reply.code(409).send({
        error: repeats ? clashMessage(result.clashes) : `That room is already booked from ${clash.start} to ${clash.end}.`,
      });
    }
    if (result.seriesId === null) return reply.code(201).send(listed(db, "b.id = ?", result.firstId)[0]);
    return reply.code(201).send({ seriesId: result.seriesId, bookings: listed(db, "b.series_id = ?", result.seriesId) });
  });

  app.get("/api/bookings/mine", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return reply;
    return listed(db, "b.user_id = ?", user.id);
  });

  app.get("/api/bookings", async (req, reply) => {
    if (!requireAdmin(req, reply)) return reply;
    return listed(db, ACTIVE);
  });

  app.delete<{ Params: { id: string } }>("/api/bookings/:id", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return reply;
    const id = Number(req.params.id);
    const booking = db.prepare(`SELECT b.user_id AS userId FROM bookings b WHERE b.id = ? AND ${ACTIVE}`).get(id) as
      | { userId: number }
      | undefined;
    if (!booking) return reply.code(404).send({ error: "No such booking." });
    const how = requireCancel(user, booking.userId, reply);
    if (!how) return reply;
    if (how === "delete") db.prepare("DELETE FROM bookings WHERE id = ?").run(id);
    else db.prepare("UPDATE bookings SET cancelled_by_admin_at = datetime('now') WHERE id = ?").run(id);
    return reply.code(204).send();
  });

  app.delete<{ Params: { id: string } }>("/api/bookings/series/:id", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return reply;
    const id = Number(req.params.id);
    const series = db
      .prepare(`SELECT s.user_id AS userId FROM booking_series s WHERE s.id = ? AND EXISTS (SELECT 1 FROM bookings b WHERE b.series_id = s.id AND ${ACTIVE})`)
      .get(id) as { userId: number } | undefined;
    if (!series) return reply.code(404).send({ error: "No such series." });
    const how = requireCancel(user, series.userId, reply);
    if (!how) return reply;
    // Only the dates still active: ones an admin already cancelled stay listed for their owner.
    if (how === "delete") db.prepare(`DELETE FROM bookings AS b WHERE b.series_id = ? AND ${ACTIVE}`).run(id);
    else db.prepare(`UPDATE bookings AS b SET cancelled_by_admin_at = datetime('now') WHERE b.series_id = ? AND ${ACTIVE}`).run(id);
    return reply.code(204).send();
  });
}
