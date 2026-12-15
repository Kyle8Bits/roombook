import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { requireAdmin, requireUser } from "../auth.js";
import type { Db } from "../db.js";
import { type Range, byStart, isDate, overlaps, timeProblem, weeklyDates } from "../time.js";

type BookingBody = { roomId?: unknown; date?: unknown; start?: unknown; end?: unknown; weeks?: unknown };
type Row = Range & { date: string; cancelledByAdmin: number };
type Listed = Omit<Row, "cancelledByAdmin"> & { cancelledByAdmin: boolean };

const MIN_WEEKS = 2;
const MAX_WEEKS = 8;

/** A booking that still holds its room. */
export const ACTIVE = "b.cancelled_at IS NULL";
// Only admins may cancel other people's bookings, so one cancelled by anyone but its owner was cancelled by an admin.
const ADMIN_CANCELLED = "b.cancelled_at IS NOT NULL AND b.cancelled_by IS NOT b.user_id";

const LIST = `SELECT b.id, b.room_id AS roomId, r.name AS roomName, b.date, b.start_time AS start, b.end_time AS end,
                     b.user_id AS userId, u.name AS userName, u.email AS userEmail, b.series_id AS seriesId,
                     (${ADMIN_CANCELLED}) AS cancelledByAdmin
              FROM bookings b JOIN rooms r ON r.id = b.room_id JOIN users u ON u.id = b.user_id`;

function byDateAndStart(a: Listed, b: Listed): number {
  return a.date.localeCompare(b.date) || byStart(a, b);
}

/** Rows as the API returns them: SQLite's 0/1 flag as a boolean, in date and time order. */
function toListed(rows: Row[]): Listed[] {
  return rows.map((b) => ({ ...b, cancelledByAdmin: Boolean(b.cancelledByAdmin) })).sort(byDateAndStart);
}

export function registerBookingRoutes(app: FastifyInstance, db: Db): void {
  const dayOf = db.prepare(`SELECT start_time AS start, end_time AS end FROM bookings b WHERE room_id = ? AND date = ? AND ${ACTIVE}`);
  const insert = db.prepare("INSERT INTO bookings (room_id, user_id, date, start_time, end_time, series_id) VALUES (?, ?, ?, ?, ?, ?)");
  const setSeries = db.prepare("UPDATE bookings SET series_id = ? WHERE id = ?");
  const byId = db.prepare(`${LIST} WHERE b.id = ?`);
  const stamp = db.prepare("UPDATE bookings SET cancelled_at = datetime('now'), cancelled_by = ? WHERE id = ?");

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
    const repeat = weeks !== undefined && weeks !== null;
    if (repeat && !(typeof weeks === "number" && Number.isInteger(weeks) && weeks >= MIN_WEEKS && weeks <= MAX_WEEKS)) {
      return reply.code(400).send({ error: `Repeat for ${MIN_WEEKS} to ${MAX_WEEKS} weeks.` });
    }
    const dates = repeat ? weeklyDates(date, weeks) : [date];
    if (!dates.every(isDate)) return reply.code(400).send({ error: "Choose a date." });

    const clashes = dates.flatMap((d) => {
      const clash = (dayOf.all(roomId, d) as Range[]).find((b) => overlaps(b, { start, end }));
      return clash ? [{ date: d, ...clash }] : [];
    });
    if (clashes.length && !repeat) {
      return reply.code(409).send({ error: `That room is already booked from ${clashes[0].start} to ${clashes[0].end}.` });
    }
    if (clashes.length) {
      const list = clashes.map((c) => `${c.date} (${c.start}–${c.end})`).join(", ");
      return reply.code(409).send({ error: `Nothing was booked. The room is already taken on ${list}.`, clashes: clashes.map((c) => c.date) });
    }

    // The clash check above and these inserts run without an await between them, so no other request can book in between;
    // the transaction makes a series whole or nothing if an insert fails.
    const ids = db.transaction(() => {
      const first = Number(insert.run(roomId, user.id, dates[0], start, end, null).lastInsertRowid);
      if (!repeat) return [first];
      setSeries.run(first, first);
      return [first, ...dates.slice(1).map((d) => Number(insert.run(roomId, user.id, d, start, end, first).lastInsertRowid))];
    })();
    const made = toListed(ids.map((id) => byId.get(id) as Row));
    return reply.code(201).send(repeat ? { seriesId: ids[0], bookings: made } : made[0]);
  });

  // The member's bookings, plus the ones an admin cancelled so they can see that it happened.
  app.get("/api/bookings/mine", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return reply;
    return toListed(db.prepare(`${LIST} WHERE b.user_id = ? AND (${ACTIVE} OR ${ADMIN_CANCELLED})`).all(user.id) as Row[]);
  });

  app.get("/api/bookings", async (req, reply) => {
    if (!requireAdmin(req, reply)) return reply;
    return toListed(db.prepare(`${LIST} WHERE ${ACTIVE}`).all() as Row[]);
  });

  /** Cancels these still-active bookings when the user owns them all or is an admin. */
  function cancelBookings(rows: { id: number; userId: number }[], missing: string, req: FastifyRequest, reply: FastifyReply) {
    const user = requireUser(req, reply);
    if (!user) return reply;
    if (!rows.length) return reply.code(404).send({ error: missing });
    if (rows.some((b) => b.userId !== user.id) && user.role !== "admin") {
      return reply.code(403).send({ error: "You can only cancel your own bookings." });
    }
    db.transaction(() => rows.forEach((b) => stamp.run(user.id, b.id)))();
    return reply.code(204).send();
  }

  const activeWhere = (where: string) => db.prepare(`SELECT id, user_id AS userId FROM bookings b WHERE ${where} AND ${ACTIVE}`);
  const activeSeries = activeWhere("series_id = ?");
  const activeBooking = activeWhere("id = ?");

  app.delete<{ Params: { id: string } }>("/api/bookings/series/:id", async (req, reply) =>
    cancelBookings(activeSeries.all(Number(req.params.id)) as { id: number; userId: number }[], "No such series.", req, reply),
  );

  app.delete<{ Params: { id: string } }>("/api/bookings/:id", async (req, reply) =>
    cancelBookings(activeBooking.all(Number(req.params.id)) as { id: number; userId: number }[], "No such booking.", req, reply),
  );
}
