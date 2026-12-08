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

describe("room filters", () => {
  // Seed rooms: Board room (floor 3, cap 12), Focus 1 (floor 2, cap 2), Focus 2 (floor 2, cap 2), Training (floor 1, cap 20).
  const names = async (query: string) =>
    (await call("member", "GET", `/api/rooms${query}`)).json().map((r: { name: string }) => r.name);

  it("searches by name, case-insensitive substring", async () => {
    expect(await names("?name=focus")).toEqual(["Focus 1", "Focus 2"]);
    expect(await names("?name=BOARD")).toEqual(["Board room"]);
    expect(await names("?name=")).toHaveLength(4);
  });

  it("folds Unicode case in the name search, not just ASCII", async () => {
    await call("admin", "POST", "/api/rooms", { name: "Phòng Họp", floor: 5, capacity: 8 });
    expect(await names("?name=PHÒNG")).toEqual(["Phòng Họp"]);
    expect(await names("?name=họp")).toEqual(["Phòng Họp"]);
  });

  it("filters by minimum capacity and by floor", async () => {
    expect(await names("?minCapacity=10")).toEqual(["Board room", "Training"]);
    expect(await names("?floor=2")).toEqual(["Focus 1", "Focus 2"]);
  });

  it("combines filters with AND", async () => {
    expect(await names("?floor=2&minCapacity=2&name=focus")).toEqual(["Focus 1", "Focus 2"]);
    expect(await names("?floor=2&minCapacity=3")).toEqual([]);
  });

  it("keeps only rooms free in the slot; touching bookings don't exclude a room", async () => {
    await book("member", 1, "10:00", "11:00"); // Board room booked 10:00-11:00 on 2026-03-02
    expect(await names("?date=2026-03-02&start=10:30&end=11:30")).toEqual(["Focus 1", "Focus 2", "Training"]);
    expect(await names("?date=2026-03-02&start=11:00&end=12:00")).toEqual(["Board room", "Focus 1", "Focus 2", "Training"]);
    expect(await names("?date=2026-03-03&start=10:30&end=11:30")).toHaveLength(4); // a different day is unaffected
  });

  it("combines free-between with the other filters", async () => {
    await book("member", 2, "9:00", "10:00"); // Focus 1 (floor 2) booked 9:00-10:00
    expect(await names("?floor=2&date=2026-03-02&start=9:30&end=10:30")).toEqual(["Focus 2"]);
  });

  it("computes overlap by minutes, not by string order, across the 9:00/10:00 boundary", async () => {
    await book("member", 1, "9:00", "10:00"); // Board room booked 9:00-10:00
    // A string compare ("9:00" < "12:00" is false) would wrongly call the room free for 8:00-12:00.
    expect(await names("?date=2026-03-02&start=8:00&end=12:00")).not.toContain("Board room");
  });

  it("rejects bad or partial filter params with 400", async () => {
    expect((await call("member", "GET", "/api/rooms?minCapacity=lots")).statusCode).toBe(400);
    expect((await call("member", "GET", "/api/rooms?minCapacity=0")).statusCode).toBe(400); // below the minimum of 1
    expect((await call("member", "GET", "/api/rooms?minCapacity=-1")).statusCode).toBe(400); // negative capacity is nonsense
    expect((await call("member", "GET", "/api/rooms?floor=two")).statusCode).toBe(400);
    expect((await call("member", "GET", "/api/rooms?date=2026-03-02")).statusCode).toBe(400); // partial free-between
    expect((await call("member", "GET", "/api/rooms?date=2026-02-30&start=10:00&end=11:00")).statusCode).toBe(400); // impossible calendar date
    expect((await call("member", "GET", "/api/rooms?date=2026-03-02&start=10:15&end=11:00")).statusCode).toBe(400); // off the half hour
    expect((await call("member", "GET", "/api/rooms?date=2026-03-02&start=12:00&end=11:00")).statusCode).toBe(400); // end before start
  });

  it("lists every room in name order when no filters are given, for both roles", async () => {
    expect(await names("")).toEqual(["Board room", "Focus 1", "Focus 2", "Training"]);
    expect((await call("admin", "GET", "/api/rooms")).json().map((r: { name: string }) => r.name)).toEqual([
      "Board room",
      "Focus 1",
      "Focus 2",
      "Training",
    ]);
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
    expect((await call("member", "GET", "/api/bookings/mine")).json()).toEqual([]);
  });

  it("shows all bookings to admins only", async () => {
    await book("member", 1, "10:00", "11:00");
    expect((await call("member", "GET", "/api/bookings")).statusCode).toBe(403);
    expect((await call("admin", "GET", "/api/bookings")).json()).toHaveLength(1);
  });
});
