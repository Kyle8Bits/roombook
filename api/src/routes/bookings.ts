import type { FastifyInstance } from "fastify";
import { type User, requireAdmin, requireUser } from "../auth.js";
import type { Db } from "../db.js";
import { type Range, addWeeks, byStart, isDate, overlaps, timeProblem } from "../time.js";

type BookingBody = { roomId?: unknown; date?: unknown; start?: unknown; end?: unknown; weeks?: unknown };
type Listed = Range & { date: string };
type Owned = { id: number; userId: number; cancelled: number };

const LIST = `SELECT b.id, b.room_id AS roomId, r.name AS roomName, b.date, b.start_time AS start, b.end_time AS end,
                     b.user_id AS userId, u.name AS userName, u.email AS userEmail, b.series_id AS seriesId,
                     CASE WHEN b.cancelled_by_admin_at IS NULL THEN NULL ELSE 'admin' END AS cancelledBy
              FROM bookings b JOIN rooms r ON r.id = b.room_id JOIN users u ON u.id = b.user_id`;
const OWNED = "SELECT id, user_id AS userId, cancelled_by_admin_at IS NOT NULL AS cancelled FROM bookings";

function byDateAndStart(a: Listed, b: Listed): number {
  return a.date.localeCompare(b.date) || byStart(a, b);
}

const andList = new Intl.ListFormat("en-GB", { type: "conjunction" });

/** How many weekly dates to book: 1 when `weeks` is left out, 2 to 8 for a repeat, null when it is anything else. */
function weekCount(weeks: unknown): number | null {
  if (weeks === undefined) return 1;
  return typeof weeks === "number" && Number.isInteger(weeks) && weeks >= 2 && weeks <= 8 ? weeks : null;
}

export function registerBookingRoutes(app: FastifyInstance, db: Db): void {
  const sameDay = db.prepare("SELECT start_time AS start, end_time AS end FROM live_bookings WHERE room_id = ? AND date = ?");
  const insert = db.prepare("INSERT INTO bookings (room_id, user_id, date, start_time, end_time, series_id) VALUES (?, ?, ?, ?, ?, ?)");
  const setSeries = db.prepare("UPDATE bookings SET series_id = ? WHERE id = ?");
  const byId = db.prepare(`${LIST} WHERE b.id = ?`);
  const remove = db.prepare("DELETE FROM bookings WHERE id = ?");
  const markCancelled = db.prepare("UPDATE bookings SET cancelled_by_admin_at = datetime('now') WHERE id = ?");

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
    const count = weekCount(weeks);
    if (count === null) return reply.code(400).send({ error: "Repeat every week for 2 to 8 weeks." });
    const repeats = count > 1;
    const dates = Array.from({ length: count }, (_, i) => addWeeks(date, i));
    if (!dates.every(isDate)) return reply.code(400).send({ error: "Choose a date." });

    // Checking every date and inserting in one transaction keeps a series all-or-nothing.
    const result = db.transaction(() => {
      const clashes = dates.flatMap((d) => {
        const clash = (sameDay.all(roomId, d) as Range[]).find((b) => overlaps(b, { start, end }));
        return clash ? [{ date: d, ...clash }] : [];
      });
      if (clashes.length) return { clashes, ids: [] };
      // A series is named after its first booking, so that one gets its own id once it has one.
      const first = Number(insert.run(roomId, user.id, dates[0], start, end, null).lastInsertRowid);
      const seriesId = repeats ? first : null;
      if (seriesId) setSeries.run(seriesId, first);
      const rest = dates.slice(1).map((d) => Number(insert.run(roomId, user.id, d, start, end, seriesId).lastInsertRowid));
      return { clashes: null, ids: [first, ...rest] };
    })();

    if (result.clashes) {
      if (!repeats) {
        const [clash] = result.clashes;
        return reply.code(409).send({ error: `That room is already booked from ${clash.start} to ${clash.end}.` });
      }
      const taken = result.clashes.map((c) => `${c.date} (${c.start}–${c.end})`);
      return reply.code(409).send({
        error: `Nothing was booked. The room is already booked on ${andList.format(taken)}.`,
        clashes: result.clashes.map((c) => c.date),
      });
    }
    const made = result.ids.map((id) => byId.get(id));
    return reply.code(201).send(repeats ? made : made[0]);
  });

  app.get("/api/bookings/mine", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return reply;
    return (db.prepare(`${LIST} WHERE b.user_id = ?`).all(user.id) as Listed[]).sort(byDateAndStart);
  });

  app.get("/api/bookings", async (req, reply) => {
    if (!requireAdmin(req, reply)) return reply;
    return (db.prepare(LIST).all() as Listed[]).sort(byDateAndStart);
  });

  /** The user's own bookings are removed; an admin's cancel of someone else's is kept and marked, so the owner sees it. */
  function cancel(user: User, bookings: Owned[]): { code: number; error?: string } {
    if (!bookings.length) return { code: 404, error: "No such booking." };
    if (user.role !== "admin" && bookings.some((b) => b.userId !== user.id)) {
      return { code: 403, error: "You can only cancel your own bookings." };
    }
    const open = bookings.filter((b) => !b.cancelled);
    if (!open.length) return { code: 409, error: "An admin has already cancelled this." };
    db.transaction(() => {
      for (const b of open) {
        if (b.userId === user.id) remove.run(b.id);
        else markCancelled.run(b.id);
      }
    })();
    return { code: 204 };
  }

  app.delete<{ Params: { id: string } }>("/api/bookings/:id", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return reply;
    const { code, error } = cancel(user, db.prepare(`${OWNED} WHERE id = ?`).all(Number(req.params.id)) as Owned[]);
    return reply.code(code).send(error ? { error } : undefined);
  });

  app.delete<{ Params: { id: string } }>("/api/series/:id", async (req, reply) => {
    const user = requireUser(req, reply);
    if (!user) return reply;
    const { code, error } = cancel(user, db.prepare(`${OWNED} WHERE series_id = ?`).all(Number(req.params.id)) as Owned[]);
    return reply.code(code).send(error ? { error } : undefined);
  });
}
