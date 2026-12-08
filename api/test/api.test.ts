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

  it("detects an overlap across the single/two-digit hour boundary", async () => {
    // "9:00" sorts after "10:00" as a string; the overlap must be judged by minutes, not text.
    expect((await book("member", 1, "9:00", "11:00")).statusCode).toBe(201);
    expect((await book("member2", 1, "10:00", "10:30")).statusCode).toBe(409);
    expect((await book("member2", 1, "8:00", "9:30")).statusCode).toBe(409);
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
    const a = (await book("member", 1, "10:00", "11:00")).json()[0];
    const b = (await book("member", 1, "11:00", "12:00")).json()[0];
    expect((await call("member2", "DELETE", `/api/bookings/${a.id}`)).statusCode).toBe(403);
    expect((await call("member", "DELETE", `/api/bookings/${a.id}`)).statusCode).toBe(204);
    expect((await call("admin", "DELETE", `/api/bookings/${b.id}`)).statusCode).toBe(204);
    // The member's own cancellation (a) removes it; the admin's cancellation (b) stays, marked, so the member sees it.
    const list = (await call("member", "GET", "/api/bookings/mine")).json();
    expect(list.map((x: { id: number }) => x.id)).toEqual([b.id]);
    expect(list[0].cancelledAt).toBeTruthy();
  });

  it("shows all bookings to admins only", async () => {
    await book("member", 1, "10:00", "11:00");
    expect((await call("member", "GET", "/api/bookings")).statusCode).toBe(403);
    expect((await call("admin", "GET", "/api/bookings")).json()).toHaveLength(1);
  });
});

const series = (who: string, roomId: number, weeks: number, start = "10:00", end = "11:00", date = "2026-03-02") =>
  call(who, "POST", "/api/bookings", { roomId, date, start, end, repeatWeeks: weeks });
const mine = async (who: string) => (await call(who, "GET", "/api/bookings/mine")).json();

describe("recurring bookings", () => {
  it("books a weekly series on the same weekday and time, all sharing one series", async () => {
    const res = await series("member", 1, 3);
    expect(res.statusCode).toBe(201);
    const made = res.json();
    expect(made).toHaveLength(3);
    expect(made.map((b: { date: string }) => b.date)).toEqual(["2026-03-02", "2026-03-09", "2026-03-16"]);
    expect(made[0].seriesId).toBeTruthy();
    expect(made.every((b: { seriesId: string }) => b.seriesId === made[0].seriesId)).toBe(true);
  });

  it("accepts repeatWeeks only as a whole 2–8, booking nothing otherwise", async () => {
    for (const bad of [1, 0, 9, 2.5, "3", -3]) {
      const res = await call("member", "POST", "/api/bookings", { roomId: 1, date: "2026-03-02", start: "10:00", end: "11:00", repeatWeeks: bad });
      expect(res.statusCode).toBe(400);
    }
    expect(await mine("member")).toEqual([]);
  });

  it("books a single, series-less booking when repeat is omitted", async () => {
    const made = (await book("member", 1, "10:00", "11:00")).json();
    expect(made).toHaveLength(1);
    expect(made[0].seriesId == null).toBe(true);
  });

  it("books nothing and lists every clashing date when any week clashes", async () => {
    await book("member2", 1, "10:00", "11:00", "2026-03-09"); // week 2
    await book("member2", 1, "10:30", "11:30", "2026-03-16"); // week 3 (overlaps)
    const res = await series("member", 1, 3);
    expect(res.statusCode).toBe(409);
    const msg = res.json().error;
    expect(msg).toContain("2026-03-09");
    expect(msg).toContain("2026-03-16");
    expect(msg).not.toContain("2026-03-02"); // the free week isn't named
    expect(await mine("member")).toEqual([]); // nothing booked for the member
  });
});

describe("cancelling bookings and series", () => {
  it("lets a member cancel one date of their series, leaving the rest", async () => {
    const made = (await series("member", 1, 3)).json();
    expect((await call("member", "DELETE", `/api/bookings/${made[1].id}`)).statusCode).toBe(204);
    expect((await mine("member")).map((b: { date: string }) => b.date)).toEqual(["2026-03-02", "2026-03-16"]);
  });

  it("lets a member cancel their whole series at once", async () => {
    const made = (await series("member", 1, 3)).json();
    expect((await call("member", "DELETE", `/api/bookings/series/${made[0].seriesId}`)).statusCode).toBe(204);
    expect(await mine("member")).toEqual([]);
  });

  it("keeps an admin-cancelled booking visible to the member, marked cancelled, and off the admin list", async () => {
    const b = (await book("member", 1, "10:00", "11:00")).json()[0];
    expect((await call("admin", "DELETE", `/api/bookings/${b.id}`)).statusCode).toBe(204);
    const list = await mine("member");
    expect(list).toHaveLength(1);
    expect(list[0].cancelledAt).toBeTruthy();
    expect((await call("admin", "GET", "/api/bookings")).json()).toEqual([]);
  });

  it("lets an admin cancel a member's whole series; the member sees each date cancelled", async () => {
    const made = (await series("member", 1, 3)).json();
    expect((await call("admin", "DELETE", `/api/bookings/series/${made[0].seriesId}`)).statusCode).toBe(204);
    const list = await mine("member");
    expect(list).toHaveLength(3);
    expect(list.every((b: { cancelledAt: string | null }) => b.cancelledAt)).toBe(true);
  });

  it("does not let a member cancel another member's booking or series", async () => {
    const b = (await book("member", 1, "10:00", "11:00")).json()[0];
    expect((await call("member2", "DELETE", `/api/bookings/${b.id}`)).statusCode).toBe(403);
    const made = (await series("member", 2, 2)).json();
    expect((await call("member2", "DELETE", `/api/bookings/series/${made[0].seriesId}`)).statusCode).toBe(403);
    expect(await mine("member")).toHaveLength(3); // nothing was cancelled
  });

  it("frees the slot once a booking is cancelled, so it can be booked again", async () => {
    const b = (await book("member", 1, "10:00", "11:00")).json()[0];
    await call("admin", "DELETE", `/api/bookings/${b.id}`); // admin soft-cancel
    expect((await book("member2", 1, "10:00", "11:00")).statusCode).toBe(201);
  });
});
