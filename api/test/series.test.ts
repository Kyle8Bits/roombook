import type { FastifyInstance } from "fastify";
import { beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { hashPassword } from "../src/auth.js";
import { openDb } from "../src/db.js";

let app: FastifyInstance;
const cookies: Record<string, string> = {};
const PASSWORD = "test-password";

beforeEach(async () => {
  const db = openDb(":memory:");
  const add = db.prepare("INSERT INTO users (email, name, role, password_hash) VALUES (?, ?, ?, ?)");
  const hash = hashPassword(PASSWORD);
  add.run("admin@test.local", "Ada Admin", "admin", hash);
  add.run("member@test.local", "Mai Member", "member", hash);
  add.run("member2@test.local", "Minh Member", "member", hash);
  app = buildApp(db, { secret: "test-secret" });
  await app.ready();
  for (const who of ["admin", "member", "member2"]) {
    const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: `${who}@test.local`, password: PASSWORD } });
    cookies[who] = String(res.headers["set-cookie"]).split(";")[0];
  }
});

function call(who: string, method: "GET" | "POST" | "DELETE", url: string, payload?: object) {
  return app.inject({ method, url, payload, headers: { cookie: cookies[who] } });
}

type Listed = { id: number; date: string; start: string; seriesId: number | null; cancelledByAdmin: boolean };

// 2030-01-07 is a Monday.
const MONDAY = "2030-01-07";
const book = (who: string, date: string, start: string, end: string, repeatWeeks?: unknown) =>
  call(who, "POST", "/api/bookings", { roomId: 1, date, start, end, ...(repeatWeeks === undefined ? {} : { repeatWeeks }) });
const mine = async (who = "member") => (await call(who, "GET", "/api/bookings/mine")).json() as Listed[];
const roomDay = async (date: string) => (await call("member", "GET", `/api/rooms/1/bookings?date=${date}`)).json() as Listed[];

describe("weekly series", () => {
  it("books the same room and time every week, N dates in total, as one series", async () => {
    const res = await book("member", MONDAY, "10:00", "11:00", 4);
    expect(res.statusCode).toBe(201);
    const { seriesId, bookings } = res.json();
    expect(Number.isInteger(seriesId)).toBe(true);
    expect(bookings.map((b: Listed) => b.date)).toEqual(["2030-01-07", "2030-01-14", "2030-01-21", "2030-01-28"]);
    const listed = await mine();
    expect(listed.map((b) => [b.date, b.start, b.seriesId])).toEqual([
      ["2030-01-07", "10:00", seriesId],
      ["2030-01-14", "10:00", seriesId],
      ["2030-01-21", "10:00", seriesId],
      ["2030-01-28", "10:00", seriesId],
    ]);
  });

  it("books 2 and 8 weeks, across a month and a year end", async () => {
    expect((await book("member", "2030-12-23", "10:00", "11:00", 2)).json().bookings.map((b: Listed) => b.date)).toEqual([
      "2030-12-23",
      "2030-12-30",
    ]);
    expect((await book("member", "2031-02-03", "10:00", "11:00", 8)).json().bookings).toHaveLength(8);
  });

  it("refuses a repeat outside 2 to 8 weeks and books nothing", async () => {
    for (const weeks of [1, 9, 0, 2.5, "4", null]) {
      const res = await book("member", MONDAY, "10:00", "11:00", weeks);
      expect(res.statusCode, `repeatWeeks=${JSON.stringify(weeks)}`).toBe(400);
      expect(res.json().error).toBe("Repeat for 2 to 8 weeks.");
    }
    expect(await mine()).toEqual([]);
  });

  it("keeps a single booking a single booking", async () => {
    const res = await book("member", MONDAY, "10:00", "11:00");
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ date: MONDAY, start: "10:00", seriesId: null });
  });

  it("books nothing when any week clashes, and names every clashing date", async () => {
    await book("member2", "2030-01-14", "10:00", "11:00");
    await book("member2", "2030-01-28", "10:30", "11:30");
    const res = await book("member", MONDAY, "10:00", "11:00", 4);
    expect(res.statusCode).toBe(409);
    expect(res.json().clashes).toEqual(["2030-01-14", "2030-01-28"]);
    expect(res.json().error).toBe(
      "Nothing was booked. The room is already booked on 2030-01-14 (10:00–11:00) and 2030-01-28 (10:30–11:30).",
    );
    expect(await mine()).toEqual([]);
  });
});

describe("cancelling a series", () => {
  async function series(who = "member", weeks = 3) {
    return (await book(who, MONDAY, "10:00", "11:00", weeks)).json() as { seriesId: number; bookings: Listed[] };
  }

  it("lets the member cancel one date and keeps the others", async () => {
    const { seriesId, bookings } = await series();
    expect((await call("member", "DELETE", `/api/bookings/${bookings[1].id}`)).statusCode).toBe(204);
    expect((await mine()).map((b) => [b.date, b.seriesId])).toEqual([
      ["2030-01-07", seriesId],
      ["2030-01-21", seriesId],
    ]);
  });

  it("lets the member cancel the whole series", async () => {
    const { seriesId } = await series();
    await book("member", "2030-01-08", "10:00", "11:00");
    expect((await call("member", "DELETE", `/api/bookings/series/${seriesId}`)).statusCode).toBe(204);
    expect((await mine()).map((b) => b.date)).toEqual(["2030-01-08"]);
  });

  it("stops other members cancelling a series or one of its dates", async () => {
    const { seriesId, bookings } = await series();
    expect((await call("member2", "DELETE", `/api/bookings/series/${seriesId}`)).statusCode).toBe(403);
    expect((await call("member2", "DELETE", `/api/bookings/${bookings[0].id}`)).statusCode).toBe(403);
    expect((await call("member", "DELETE", "/api/bookings/series/9999")).statusCode).toBe(404);
    expect(await mine()).toHaveLength(3);
  });

  it("lists every date of a series to admins, with its series id", async () => {
    const { seriesId } = await series();
    const all = (await call("admin", "GET", "/api/bookings")).json() as Listed[];
    expect(all.map((b) => b.seriesId)).toEqual([seriesId, seriesId, seriesId]);
  });
});

describe("admin cancellations", () => {
  it("shows the member a date an admin cancelled, and frees the slot", async () => {
    const { bookings } = (await book("member", MONDAY, "10:00", "11:00", 3)).json();
    expect((await call("admin", "DELETE", `/api/bookings/${bookings[1].id}`)).statusCode).toBe(204);

    expect((await mine()).map((b) => [b.date, b.cancelledByAdmin])).toEqual([
      ["2030-01-07", false],
      ["2030-01-14", true],
      ["2030-01-21", false],
    ]);
    expect(await roomDay("2030-01-14")).toEqual([]);
    expect(((await call("admin", "GET", "/api/bookings")).json() as Listed[]).map((b) => b.date)).toEqual(["2030-01-07", "2030-01-21"]);
    expect((await book("member2", "2030-01-14", "10:00", "11:00")).statusCode).toBe(201);
  });

  it("shows the member a whole series an admin cancelled, and frees every slot", async () => {
    const { seriesId } = (await book("member", MONDAY, "10:00", "11:00", 3)).json();
    expect((await call("admin", "DELETE", `/api/bookings/series/${seriesId}`)).statusCode).toBe(204);
    expect((await mine()).map((b) => b.cancelledByAdmin)).toEqual([true, true, true]);
    expect((await book("member2", MONDAY, "10:00", "11:00", 3)).statusCode).toBe(201);
  });

  it("marks a single booking an admin cancelled", async () => {
    const single = (await book("member", MONDAY, "10:00", "11:00")).json();
    expect((await call("admin", "DELETE", `/api/bookings/${single.id}`)).statusCode).toBe(204);
    expect((await mine()).map((b) => b.cancelledByAdmin)).toEqual([true]);
  });

  it("refuses to cancel what is already cancelled", async () => {
    const single = (await book("member", MONDAY, "10:00", "11:00")).json();
    await call("admin", "DELETE", `/api/bookings/${single.id}`);
    expect((await call("admin", "DELETE", `/api/bookings/${single.id}`)).statusCode).toBe(404);
    expect((await call("member", "DELETE", `/api/bookings/${single.id}`)).statusCode).toBe(404);
  });

  it("deletes an admin's own booking like anyone else's", async () => {
    const own = (await book("admin", MONDAY, "10:00", "11:00")).json();
    expect((await call("admin", "DELETE", `/api/bookings/${own.id}`)).statusCode).toBe(204);
    expect(await mine("admin")).toEqual([]);
  });
});
