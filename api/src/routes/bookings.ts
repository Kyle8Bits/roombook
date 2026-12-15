import type { FastifyInstance } from "fastify";
import { requireAdmin, requireUser } from "../auth.js";
import type { Db } from "../db.js";
import { type Range, byStart, isDate, overlaps, timeProblem, weeklyDates } from "../time.js";

type BookingBody = { roomId?: unknown; date?: unknown; start?: unknown; end?: unknown; weeks?: unknown };
type Listed = Range & { date: string; cancelledByAdmin: number | boolean };
type Outcome = { clashes: (Range & { date: string })[] } | { seriesId: number | null; bookings: Listed[] };

export const MIN_WEEKS = 2;
export const MAX_WEEKS = 8;

// A booking cancelled by someone other than its owner was cancelled by an admin: only admins may cancel others' bookings.
const LIST = `SELECT b.id, b.room_id AS roomId, r.name AS roomName, b.date, b.start_time AS start, b.end_time AS end,
                     b.user_id AS userId, u.name AS userName, u.email AS userEmail, b.series_id AS seriesId,
                     (b.cancelled_at IS NOT NULL AND b.cancelled_by IS NOT b.user_id) AS cancelledByAdmin
              FROM bookings b JOIN rooms r ON r.id = b.room_id JOIN users u ON u.id = b.user_id`;
const ACTIVE = "b.cancelled_at IS NULL";

function byDateAndStart(a: Listed, b: Listed): number {
  return a.date.localeCompare(b.date) || byStart(a, b);
}

function listed(rows: Listed[]): Listed[] {
  return rows.map((b) => ({ ...b, cancelledByAdmin: Boolean(b.cancelledByAdmin) })).sort(byDateAndStart);
}

export function registerBookingRoutes(app: FastifyInstance, db: Db): void {
  app.post<{ Body: BookingBody }>("/api/bookings", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return reply;
    const { roomId, date, start, end, weeks } = req.body ?? {};
    if (!Number.isInteger(roomId) || !db.prepare("SELECT 1 FROM rooms WHERE id = ?").get(roomId)) {
      return reply.code(400).send({ error: "Choose a room." });
    }
    if (!isDate(date)) return reply.code(400).send({ error: "Choose a date." });
    if (typeof start !== "string" || typeof end !== "string") return reply.code(400).send({ error: "Choose a start and an end time." });
    const problem = timeProblem({ start, end });
    if (problem) return reply.code(400).send({ error: problem });
    const repeat = weeks !== undefined;
    if (repeat && !(Number.isInteger(weeks) && (weeks as number) >= MIN_WEEKS && (weeks as number) <= MAX_WEEKS)) {
      return reply.code(400).send({ error: `Repeat for ${MIN_WEEKS} to ${MAX_WEEKS} weeks.` });
    }

    const dayOf = db.prepare(`SELECT start_time AS start, end_time AS end FROM bookings b WHERE room_id = ? AND date = ? AND ${ACTIVE}`);
    const insert = db.prepare("INSERT INTO bookings (room_id, user_id, date, start_time, end_time, series_id) VALUES (?, ?, ?, ?, ?, ?)");
    const byId = db.prepare(`${LIST} WHERE b.id = ?`);
    // Check every date and insert in one transaction, so a series is booked whole or not at all.
    const outcome = db.transaction((): Outcome => {
      const dates = weeklyDates(date, repeat ? (weeks as number) : 1);
      const clashes = dates.flatMap((d) => {
        const clash = (dayOf.all(roomId, d) as Range[]).find((b) => overlaps(b, { start, end }));
        return clash ? [{ date: d, ...clash }] : [];
      });
      if (clashes.length) return { clashes };
      let seriesId: number | null = null;
      const ids = dates.map((d) => {
        const id = Number(insert.run(roomId, user.id, d, start, end, seriesId).lastInsertRowid);
        if (repeat && seriesId === null) {
          seriesId = id;
          db.prepare("UPDATE bookings SET series_id = ? WHERE id = ?").run(id, id);
        }
        return id;
      });
      return { seriesId, bookings: listed(ids.map((id) => byId.get(id) as Listed)) };
    })();

    if ("clashes" in outcome) {
      const [first] = outcome.clashes;
      if (!repeat) return reply.code(409).send({ error: `That room is already booked from ${first.start} to ${first.end}.` });
      const list = outcome.clashes.map((c) => `${c.date} (${c.start}–${c.end})`).join(", ");
      return reply
        .code(409)
        .send({ error: `Nothing was booked. The room is already taken on ${list}.`, clashes: outcome.clashes.map((c) => c.date) });
    }
    return reply.code(201).send(repeat ? outcome : outcome.bookings[0]);
  });

  // The member's bookings, plus the ones an admin cancelled so they can see that it happened.
  app.get("/api/bookings/mine", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return reply;
    return listed(db.prepare(`${LIST} WHERE b.user_id = ? AND (${ACTIVE} OR b.cancelled_by IS NOT b.user_id)`).all(user.id) as Listed[]);
  });

  app.get("/api/bookings", async (req, reply) => {
    if (!requireAdmin(req, reply)) return reply;
    return listed(db.prepare(`${LIST} WHERE ${ACTIVE}`).all() as Listed[]);
  });

  /** Cancels the still-active bookings matched by `where`: the owner or an admin may. */
  function cancel(where: string, param: number, missing: string) {
    return async (req: Parameters<typeof requireUser>[0], reply: Parameters<typeof requireUser>[1]) => {
      const user = requireUser(req, reply);
      if (!user) return reply;
      const rows = db.prepare(`SELECT id, user_id AS userId FROM bookings b WHERE ${where} AND ${ACTIVE}`).all(param) as {
        id: number;
        userId: number;
      }[];
      if (!rows.length) return reply.code(404).send({ error: missing });
      if (rows.some((b) => b.userId !== user.id) && user.role !== "admin") {
        return reply.code(403).send({ error: "You can only cancel your own bookings." });
      }
      const stamp = db.prepare("UPDATE bookings SET cancelled_at = datetime('now'), cancelled_by = ? WHERE id = ?");
      db.transaction(() => rows.forEach((b) => stamp.run(user.id, b.id)))();
      return reply.code(204).send();
    };
  }

  app.delete<{ Params: { id: string } }>("/api/bookings/series/:id", (req, reply) =>
    cancel("series_id = ?", Number(req.params.id), "No such series.")(req, reply),
  );

  app.delete<{ Params: { id: string } }>("/api/bookings/:id", (req, reply) =>
    cancel("id = ?", Number(req.params.id), "No such booking.")(req, reply),
  );
}
