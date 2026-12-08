import type { FastifyInstance } from "fastify";
import { requireAdmin, requireUser } from "../auth.js";
import type { Db } from "../db.js";
import { type Range, byStart, isDate, overlaps, timeProblem, weeklyDates } from "../time.js";

type BookingBody = { roomId?: unknown; date?: unknown; start?: unknown; end?: unknown; repeatWeeks?: unknown };
type Listed = Range & { date: string };

/** A weekly repeat covers this many consecutive weeks, counting the first. */
const REPEAT_MIN = 2;
const REPEAT_MAX = 8;

const LIST = `SELECT b.id, b.room_id AS roomId, r.name AS roomName, b.date, b.start_time AS start, b.end_time AS end,
                     b.user_id AS userId, u.name AS userName, u.email AS userEmail,
                     b.series_id AS seriesId, b.cancelled_at AS cancelledAt, b.cancelled_by AS cancelledBy
              FROM bookings b JOIN rooms r ON r.id = b.room_id JOIN users u ON u.id = b.user_id`;

function byDateAndStart(a: Listed, b: Listed): number {
  return a.date.localeCompare(b.date) || byStart(a, b);
}

export function registerBookingRoutes(app: FastifyInstance, db: Db): void {
  /** The active booking of this room/date that overlaps [start, end), or undefined. Cancelled rows free the slot. */
  const clashOn = (roomId: number, date: string, range: Range): Range | undefined =>
    (
      db
        .prepare("SELECT start_time AS start, end_time AS end FROM bookings WHERE room_id = ? AND date = ? AND cancelled_at IS NULL")
        .all(roomId, date) as Range[]
    ).find((b) => overlaps(b, range));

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

    let weeks = 1;
    if (repeatWeeks !== undefined) {
      if (!Number.isInteger(repeatWeeks) || (repeatWeeks as number) < REPEAT_MIN || (repeatWeeks as number) > REPEAT_MAX) {
        return reply.code(400).send({ error: `A weekly repeat must be a whole number of weeks from ${REPEAT_MIN} to ${REPEAT_MAX}.` });
      }
      weeks = repeatWeeks as number;
    }

    // A single booking keeps the original shape (and the original clash message) so nothing downstream changes.
    if (weeks === 1) {
      const clash = clashOn(roomId as number, date, { start, end });
      if (clash) return reply.code(409).send({ error: `That room is already booked from ${clash.start} to ${clash.end}.` });
      const { lastInsertRowid } = db
        .prepare("INSERT INTO bookings (room_id, user_id, date, start_time, end_time) VALUES (?, ?, ?, ?, ?)")
        .run(roomId, user.id, date, start, end);
      return reply.code(201).send(db.prepare(`${LIST} WHERE b.id = ?`).get(lastInsertRowid));
    }

    // A weekly series is all-or-nothing: collect every clashing week, and only insert when there are none.
    const dates = weeklyDates(date, weeks);
    const clashes: { date: string; start: string; end: string }[] = [];
    let seriesId = 0;
    db.transaction(() => {
      for (const d of dates) {
        const clash = clashOn(roomId as number, d, { start, end });
        if (clash) clashes.push({ date: d, start: clash.start, end: clash.end });
      }
      if (clashes.length) return; // leave the transaction without inserting anything
      seriesId = Number(db.prepare("INSERT INTO booking_series (user_id) VALUES (?)").run(user.id).lastInsertRowid);
      const insert = db.prepare("INSERT INTO bookings (room_id, user_id, date, start_time, end_time, series_id) VALUES (?, ?, ?, ?, ?, ?)");
      for (const d of dates) insert.run(roomId, user.id, d, start, end, seriesId);
    })();

    if (clashes.length) {
      const list = clashes.map((c) => `${c.date} (${c.start}–${c.end})`).join(", ");
      return reply.code(409).send({ error: `That room is already booked on ${list}. Nothing was booked.`, clashes });
    }
    const bookings = (db.prepare(`${LIST} WHERE b.series_id = ?`).all(seriesId) as Listed[]).sort(byDateAndStart);
    return reply.code(201).send({ seriesId, bookings });
  });

  app.get("/api/bookings/mine", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return reply;
    // The member's own active bookings plus any an admin cancelled, so they can see those were cancelled by an admin.
    return (db.prepare(`${LIST} WHERE b.user_id = ?`).all(user.id) as Listed[]).sort(byDateAndStart);
  });

  app.get("/api/bookings", async (req, reply) => {
    if (!requireAdmin(req, reply)) return reply;
    // All bookings is the live schedule: admin-cancelled rows drop out of it.
    return (db.prepare(`${LIST} WHERE b.cancelled_at IS NULL`).all() as Listed[]).sort(byDateAndStart);
  });

  app.delete<{ Params: { id: string } }>("/api/bookings/:id", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return reply;
    const id = Number(req.params.id);
    const booking = db.prepare("SELECT user_id AS userId, cancelled_at AS cancelledAt FROM bookings WHERE id = ?").get(id) as
      | { userId: number; cancelledAt: string | null }
      | undefined;
    if (!booking) return reply.code(404).send({ error: "No such booking." });
    const isOwner = booking.userId === user.id;
    if (!isOwner && user.role !== "admin") {
      return reply.code(403).send({ error: "You can only cancel your own bookings." });
    }
    if (isOwner) {
      // The owner removes their own booking, or dismisses an admin-cancelled notice: the row goes either way
      // (no cancelled_at guard here, unlike the series cancel() helper, so Dismiss can clear a tombstone).
      db.prepare("DELETE FROM bookings WHERE id = ?").run(id);
    } else if (!booking.cancelledAt) {
      // An admin cancels someone else's active booking: keep a tombstone marked admin so the owner sees it.
      db.prepare("UPDATE bookings SET cancelled_at = datetime('now'), cancelled_by = 'admin' WHERE id = ?").run(id);
    }
    return reply.code(204).send();
  });

  app.delete<{ Params: { seriesId: string } }>("/api/bookings/series/:seriesId", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return reply;
    const series = db.prepare("SELECT user_id AS userId FROM booking_series WHERE id = ?").get(Number(req.params.seriesId)) as
      | { userId: number }
      | undefined;
    if (!series) return reply.code(404).send({ error: "No such series." });
    const isOwner = series.userId === user.id;
    if (!isOwner && user.role !== "admin") {
      return reply.code(403).send({ error: "You can only cancel your own bookings." });
    }
    cancel(db, "series_id", Number(req.params.seriesId), isOwner);
    return reply.code(204).send();
  });
}

/**
 * Cancel the active booking(s) matched by `column` (`id` or `series_id`). The owner's own cancellation
 * removes the row(s); an admin cancelling someone else's leaves a tombstone marked `admin` so the owner sees it.
 */
function cancel(db: Db, column: "id" | "series_id", value: number, isOwner: boolean): void {
  if (isOwner) {
    db.prepare(`DELETE FROM bookings WHERE ${column} = ? AND cancelled_at IS NULL`).run(value);
  } else {
    db.prepare(`UPDATE bookings SET cancelled_at = datetime('now'), cancelled_by = 'admin' WHERE ${column} = ? AND cancelled_at IS NULL`).run(value);
  }
}
