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
    expect((await call("member", "GET", "/api/bookings/mine")).json()).toEqual([]);
  });

  it("shows all bookings to admins only", async () => {
    await book("member", 1, "10:00", "11:00");
    expect((await call("member", "GET", "/api/bookings")).statusCode).toBe(403);
    expect((await call("admin", "GET", "/api/bookings")).json()).toHaveLength(1);
  });
});

describe("room filters", () => {
  // Seed rooms (by the first migration): Board room (floor 3, cap 12), Focus 1 (floor 2, cap 2),
  // Focus 2 (floor 2, cap 2), Training (floor 1, cap 20). GET /api/rooms orders by name.
  const names = async (url: string) => (await call("member", "GET", url)).json().map((r: { name: string }) => r.name);

  it("filters rooms by name, case-insensitively", async () => {
    expect(await names("/api/rooms?q=focus")).toEqual(["Focus 1", "Focus 2"]);
    expect(await names("/api/rooms?q=BOARD")).toEqual(["Board room"]);
    expect(await names("/api/rooms?q=zzz")).toEqual([]);
    // An empty q is no filter at all.
    expect(await names("/api/rooms?q=")).toEqual(["Board room", "Focus 1", "Focus 2", "Training"]);
  });

  it("filters rooms by minimum capacity", async () => {
    expect(await names("/api/rooms?minCapacity=10")).toEqual(["Board room", "Training"]);
    expect(await names("/api/rooms?minCapacity=20")).toEqual(["Training"]);
    expect(await names("/api/rooms?minCapacity=1")).toEqual(["Board room", "Focus 1", "Focus 2", "Training"]);
  });

  it("filters rooms by floor", async () => {
    expect(await names("/api/rooms?floor=2")).toEqual(["Focus 1", "Focus 2"]);
    expect(await names("/api/rooms?floor=1")).toEqual(["Training"]);
    expect(await names("/api/rooms?floor=9")).toEqual([]);
  });

  it("keeps only rooms free in a time slot, touching counts as free", async () => {
    const date = "2026-05-04";
    expect((await book("member", 1, "10:00", "11:00", date)).statusCode).toBe(201); // Board room busy 10-11
    // A slot overlapping the booking hides Board room; rooms with no booking remain.
    expect(await names(`/api/rooms?date=${date}&start=10:30&end=11:30`)).toEqual(["Focus 1", "Focus 2", "Training"]);
    // A slot that only touches the booking (starts exactly when it ends) leaves Board room free.
    expect(await names(`/api/rooms?date=${date}&start=11:00&end=12:00`)).toContain("Board room");
    // A slot that touches on the other side (ends exactly when it starts) is free too.
    expect(await names(`/api/rooms?date=${date}&start=09:00&end=10:00`)).toContain("Board room");
    // Overlap must be computed on minutes, not on the un-padded "H:MM" strings: a 09:00-10:00 booking
    // overlaps a 09:30-10:30 slot even though "9:00" > "10:30" as strings.
    expect((await book("member", 2, "9:00", "10:00", date)).statusCode).toBe(201); // Focus 1 busy 9-10
    expect(await names(`/api/rooms?date=${date}&start=9:30&end=10:30`)).not.toContain("Focus 1");
    // A booking on another day does not affect the slot.
    expect(await names(`/api/rooms?date=2026-05-05&start=10:30&end=11:30`)).toContain("Board room");
  });

  it("combines filters with AND", async () => {
    expect(await names("/api/rooms?floor=2&minCapacity=10")).toEqual([]); // floor 2 rooms seat only 2
    expect(await names("/api/rooms?q=focus&floor=2")).toEqual(["Focus 1", "Focus 2"]);
    expect(await names("/api/rooms?q=focus&floor=3")).toEqual([]);
    const date = "2026-05-04";
    await book("member", 2, "10:00", "11:00", date); // Focus 1 busy
    expect(await names(`/api/rooms?floor=2&date=${date}&start=10:00&end=11:00`)).toEqual(["Focus 2"]);
  });

  it("rejects malformed or partial filter params", async () => {
    expect((await call("member", "GET", "/api/rooms?minCapacity=abc")).statusCode).toBe(400);
    expect((await call("member", "GET", "/api/rooms?minCapacity=0")).statusCode).toBe(400);
    expect((await call("member", "GET", "/api/rooms?floor=1.5")).statusCode).toBe(400);
    expect((await call("member", "GET", "/api/rooms?date=2026-05-04&start=10:00")).statusCode).toBe(400); // no end
    expect((await call("member", "GET", "/api/rooms?start=10:00&end=11:00")).statusCode).toBe(400); // no date
    expect((await call("member", "GET", "/api/rooms?date=2026-05-04&start=10:15&end=11:00")).statusCode).toBe(400); // off the half hour
    expect((await call("member", "GET", "/api/rooms?date=2026-05-04&start=11:00&end=10:00")).statusCode).toBe(400); // end before start
    expect((await call("member", "GET", "/api/rooms?date=notadate&start=10:00&end=11:00")).statusCode).toBe(400);
  });
});
