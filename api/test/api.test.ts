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

function call(who: string | null, method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object) {
  return app.inject({ method, url, payload, headers: who ? { cookie: cookies[who] } : {} });
}

const book = (who: string, roomId: number, start: string, end: string, date = "2026-03-02") =>
  call(who, "POST", "/api/bookings", { roomId, date, start, end });

describe("sign-in", () => {
  it("refuses a wrong password and needs a session for /me", async () => {
    const bad = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "member@test.local", password: "nope" } });
    expect(bad.statusCode).toBe(401);
    expect((await call(null, "GET", "/api/auth/me")).statusCode).toBe(401);
    expect((await call("admin", "GET", "/api/auth/me")).json()).toMatchObject({ email: "admin@test.local", role: "admin" });
  });

  it("ends the session on sign-out", async () => {
    expect((await call("member", "POST", "/api/auth/logout")).statusCode).toBe(204);
    expect((await call("member", "GET", "/api/auth/me")).statusCode).toBe(401);
  });
});

describe("rooms", () => {
  it("lists the seeded rooms to any signed-in user", async () => {
    const rooms = (await call("member", "GET", "/api/rooms")).json();
    expect(rooms.map((r: { name: string }) => r.name)).toEqual(["Board room", "Focus 1", "Focus 2", "Training"]);
  });

  it("lets only admins add rooms, and checks the fields", async () => {
    expect((await call("member", "POST", "/api/rooms", { name: "Lab", floor: 1, capacity: 6 })).statusCode).toBe(403);
    expect((await call("admin", "POST", "/api/rooms", { name: "Lab", floor: 1, capacity: 0 })).statusCode).toBe(400);
    const created = await call("admin", "POST", "/api/rooms", { name: "Lab", floor: 1, capacity: 6 });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ name: "Lab", floor: 1, capacity: 6 });
  });
});

describe("bookings", () => {
  it("refuses an overlapping booking of the same room", async () => {
    expect((await book("member", 1, "10:00", "11:00")).statusCode).toBe(201);
    const clash = await book("member2", 1, "10:30", "11:30");
    expect(clash.statusCode).toBe(409);
    expect(clash.json().error).toContain("10:00 to 11:00");
  });

  it("accepts touching bookings and the same time in another room", async () => {
    expect((await book("member", 1, "13:00", "14:00")).statusCode).toBe(201);
    expect((await book("member2", 1, "14:00", "15:30")).statusCode).toBe(201);
    expect((await book("member2", 2, "13:00", "14:00")).statusCode).toBe(201);
  });

  it("checks the times", async () => {
    expect((await book("member", 1, "15:00", "14:00")).statusCode).toBe(400);
    expect((await book("member", 1, "19:30", "20:30")).statusCode).toBe(400);
    expect((await book("member", 1, "10:15", "11:00")).statusCode).toBe(400);
  });

  it("lists a member's own bookings in date and time order", async () => {
    await book("member", 1, "15:00", "16:00");
    await book("member", 2, "11:00", "12:00");
    await book("member2", 3, "11:00", "12:00");
    const mine = (await call("member", "GET", "/api/bookings/mine")).json();
    expect(mine.map((b: { start: string }) => b.start)).toEqual(["11:00", "15:00"]);
  });

  it("lets the owner or an admin cancel, nobody else", async () => {
    const a = (await book("member", 1, "10:00", "11:00")).json();
    const b = (await book("member", 1, "11:00", "12:00")).json();
    expect((await call("member2", "DELETE", `/api/bookings/${a.id}`)).statusCode).toBe(403);
    expect((await call("member", "DELETE", `/api/bookings/${a.id}`)).statusCode).toBe(204);
    expect((await call("admin", "DELETE", `/api/bookings/${b.id}`)).statusCode).toBe(204);
    const mine = (await call("member", "GET", "/api/bookings/mine")).json();
    expect(mine.map((x: { id: number; cancelledBy: string | null }) => [x.id, x.cancelledBy])).toEqual([[b.id, "admin"]]);
  });

  it("shows all bookings to admins only", async () => {
    await book("member", 1, "10:00", "11:00");
    expect((await call("member", "GET", "/api/bookings")).statusCode).toBe(403);
    expect((await call("admin", "GET", "/api/bookings")).json()).toHaveLength(1);
  });
});

const repeat = (who: string, roomId: number, start: string, end: string, weeks: unknown, date = "2026-03-02") =>
  call(who, "POST", "/api/bookings", { roomId, date, start, end, weeks });

type Listed = { id: number; date: string; start: string; seriesId: number | null; cancelledBy: string | null };
const mine = async (who: string) => (await call(who, "GET", "/api/bookings/mine")).json() as Listed[];
const dayOf = async (roomId: number, date: string) => (await call("member", "GET", `/api/rooms/${roomId}/bookings?date=${date}`)).json();

describe("weekly series", () => {
  it("books the same room and time once a week for the chosen number of weeks", async () => {
    const res = await repeat("member", 1, "10:00", "11:00", 4);
    expect(res.statusCode).toBe(201);
    const made = res.json() as Listed[];
    expect(made.map((b) => b.date)).toEqual(["2026-03-02", "2026-03-09", "2026-03-16", "2026-03-23"]);
    expect(new Set(made.map((b) => b.seriesId)).size).toBe(1);
    expect(made[0].seriesId).not.toBeNull();
    expect((await mine("member")).map((b) => b.date)).toEqual(["2026-03-02", "2026-03-09", "2026-03-16", "2026-03-23"]);
    expect(await dayOf(1, "2026-03-23")).toHaveLength(1);
  });

  it("crosses month ends and books 8 weeks at most", async () => {
    const made = (await repeat("member", 2, "9:00", "9:30", 8, "2026-12-29")).json() as Listed[];
    expect(made.map((b) => b.date)).toEqual([
      "2026-12-29", "2027-01-05", "2027-01-12", "2027-01-19", "2027-01-26", "2027-02-02", "2027-02-09", "2027-02-16",
    ]);
  });

  it("refuses a number of weeks outside 2 to 8 and books nothing", async () => {
    for (const weeks of [0, 1, 9, 2.5, "4", null]) {
      const res = await repeat("member", 1, "10:00", "11:00", weeks);
      expect(res.statusCode, `weeks ${JSON.stringify(weeks)}`).toBe(400);
      expect(res.json().error).toBe("Repeat every week for 2 to 8 weeks.");
    }
    expect(await mine("member")).toEqual([]);
  });

  it("still books a single date when weeks is left out", async () => {
    const res = await book("member", 1, "10:00", "11:00");
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ date: "2026-03-02", start: "10:00", seriesId: null, cancelledBy: null });
  });

  it("books nothing when any week clashes, and names every clashing date", async () => {
    await book("member2", 1, "10:30", "11:30", "2026-03-09");
    await book("member2", 1, "9:00", "10:30", "2026-03-23");
    await book("member2", 1, "11:00", "12:00", "2026-03-16"); // touches, no clash
    const res = await repeat("member", 1, "10:00", "11:00", 4);
    expect(res.statusCode).toBe(409);
    expect(res.json().clashes).toEqual(["2026-03-09", "2026-03-23"]);
    expect(res.json().error).toBe(
      "Nothing was booked. The room is already booked on 2026-03-09 (10:30–11:30) and 2026-03-23 (9:00–10:30).",
    );
    expect(await mine("member")).toEqual([]);
  });

  it("cancels one date of a series and leaves the others", async () => {
    const made = (await repeat("member", 1, "10:00", "11:00", 3)).json() as Listed[];
    expect((await call("member", "DELETE", `/api/bookings/${made[1].id}`)).statusCode).toBe(204);
    expect((await mine("member")).map((b) => b.date)).toEqual(["2026-03-02", "2026-03-16"]);
  });

  it("cancels a whole series for its owner or an admin, nobody else", async () => {
    const a = (await repeat("member", 1, "10:00", "11:00", 3)).json() as Listed[];
    const b = (await repeat("member", 2, "10:00", "11:00", 2)).json() as Listed[];
    expect((await call("member2", "DELETE", `/api/series/${a[0].seriesId}`)).statusCode).toBe(403);
    expect(await mine("member")).toHaveLength(5);
    expect((await call("member", "DELETE", `/api/series/${a[0].seriesId}`)).statusCode).toBe(204);
    expect((await mine("member")).map((x) => x.seriesId)).toEqual([b[0].seriesId, b[0].seriesId]);
    expect((await call("admin", "DELETE", `/api/series/${b[0].seriesId}`)).statusCode).toBe(204);
    expect((await mine("member")).every((x) => x.cancelledBy === "admin")).toBe(true);
    expect((await call("member", "DELETE", "/api/series/9999")).statusCode).toBe(404);
  });

  it("frees the room when an admin cancels, and tells the owner", async () => {
    const one = (await book("member", 1, "14:00", "15:00")).json() as Listed;
    const series = (await repeat("member", 2, "10:00", "11:00", 2)).json() as Listed[];
    expect((await call("admin", "DELETE", `/api/bookings/${one.id}`)).statusCode).toBe(204);
    expect((await call("admin", "DELETE", `/api/series/${series[0].seriesId}`)).statusCode).toBe(204);

    expect(await dayOf(1, "2026-03-02")).toEqual([]);
    expect(await dayOf(2, "2026-03-09")).toEqual([]);
    expect((await book("member2", 1, "14:00", "15:00")).statusCode).toBe(201);
    expect((await repeat("member2", 2, "10:00", "11:00", 2)).statusCode).toBe(201);

    const own = await mine("member");
    expect(own.map((b) => [b.date, b.cancelledBy])).toEqual([
      ["2026-03-02", "admin"], ["2026-03-02", "admin"], ["2026-03-09", "admin"],
    ]);
    expect((await call("member", "DELETE", `/api/bookings/${one.id}`)).statusCode).toBe(409);
    expect((await call("member", "DELETE", `/api/series/${series[0].seriesId}`)).statusCode).toBe(409);
  });

  it("removes the booking when an admin cancels their own", async () => {
    const own = (await book("admin", 1, "10:00", "11:00")).json() as Listed;
    expect((await call("admin", "DELETE", `/api/bookings/${own.id}`)).statusCode).toBe(204);
    expect(await mine("admin")).toEqual([]);
  });
});

describe("dates", () => {
  it("refuses a date that does not exist instead of booking another day", async () => {
    for (const weeks of [undefined, 2]) {
      const res = await repeat("member", 1, "10:00", "11:00", weeks, "2026-02-30");
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe("Choose a date.");
    }
    expect(await mine("member")).toEqual([]);
  });

  it("refuses a series that would run past the last date it can store", async () => {
    const res = await repeat("member", 1, "10:00", "11:00", 2, "9999-12-27");
    expect(res.statusCode).toBe(400);
    expect(await mine("member")).toEqual([]);
  });
});
