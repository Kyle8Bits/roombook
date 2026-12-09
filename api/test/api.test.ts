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

  it("refuses a booking that overlaps one starting before 10:00", async () => {
    expect((await book("member", 1, "9:00", "11:00")).statusCode).toBe(201);
    const clash = await book("member2", 1, "10:00", "10:30");
    expect(clash.statusCode).toBe(409);
    expect(clash.json().error).toContain("9:00 to 11:00");
    expect((await book("member2", 1, "8:00", "9:00")).statusCode).toBe(201);
  });

  it("refuses a date that doesn't exist", async () => {
    expect((await book("member", 1, "10:00", "11:00", "2026-02-30")).statusCode).toBe(400);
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

describe("finding a room", () => {
  const names = async (query: string, who = "member") =>
    (await call(who, "GET", `/api/rooms?${query}`)).json().map((r: { name: string }) => r.name);

  it("searches by name, ignoring case", async () => {
    expect(await names("q=focus")).toEqual(["Focus 1", "Focus 2"]);
    expect(await names("q=ROOM")).toEqual(["Board room"]);
    expect(await names("q=nothing-like-this")).toEqual([]);
  });

  it("keeps rooms with at least the minimum capacity", async () => {
    expect(await names("minCapacity=12")).toEqual(["Board room", "Training"]);
    expect(await names("minCapacity=13")).toEqual(["Training"]);
  });

  it("keeps rooms on the chosen floor", async () => {
    expect(await names("floor=2")).toEqual(["Focus 1", "Focus 2"]);
    expect(await names("floor=3")).toEqual(["Board room"]);
  });

  it("keeps only rooms with no booking overlapping the slot that day", async () => {
    await book("member", 1, "10:00", "11:00"); // Board room
    await book("member", 2, "11:00", "12:00"); // Focus 1: touches the slot's end
    await book("member", 3, "10:30", "11:30", "2026-03-03"); // Focus 2: another day
    expect(await names("date=2026-03-02&start=10:00&end=11:00")).toEqual(["Focus 1", "Focus 2", "Training"]);
    expect(await names("date=2026-03-02&start=10:30&end=11:30")).toEqual(["Focus 2", "Training"]);
  });

  it("compares times before 10:00 as times, not text", async () => {
    await book("member", 4, "9:00", "11:00"); // Training
    expect(await names("date=2026-03-02&start=10:00&end=10:30")).toEqual(["Board room", "Focus 1", "Focus 2"]);
    expect(await names("date=2026-03-02&start=8:00&end=9:00")).toContain("Training");
  });

  it("combines the filters", async () => {
    await book("member", 2, "10:00", "11:00"); // Focus 1
    expect(await names("q=focus&minCapacity=2&floor=2&date=2026-03-02&start=10:00&end=11:00")).toEqual(["Focus 2"]);
    expect(await names("q=focus&floor=3")).toEqual([]);
    expect(await names("q=focus&floor=2", "admin")).toEqual(["Focus 1", "Focus 2"]);
  });


  it("refuses filters it can't apply", async () => {
    const bad = async (query: string) => (await call("member", "GET", `/api/rooms?${query}`)).statusCode;
    expect(await bad("minCapacity=0")).toBe(400);
    expect(await bad("minCapacity=two")).toBe(400);
    expect(await bad("floor=1.5")).toBe(400);
    expect(await bad("date=2026-03-02&start=10:00")).toBe(400);
    expect(await bad("date=2026-13-40&start=10:00&end=11:00")).toBe(400);
    expect(await bad("date=2026-02-30&start=10:00&end=11:00")).toBe(400);
    expect(await bad("q=focus&q=board")).toBe(400);
    expect(await bad("date=2026-03-02&start=11:00&end=10:00")).toBe(400);
    expect((await call(null, "GET", "/api/rooms?q=focus")).statusCode).toBe(401);
  });

  it("ignores empty filters", async () => {
    expect(await names("q=&minCapacity=&floor=&date=&start=&end=")).toEqual(["Board room", "Focus 1", "Focus 2", "Training"]);
  });
});
