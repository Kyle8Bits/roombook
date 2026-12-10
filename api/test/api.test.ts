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

const TRAINING = 4;
const hours = (who: string, body: object, roomId = TRAINING) =>
  call(who, "PUT", `/api/rooms/${roomId}`, { name: "Training", floor: 1, capacity: 20, ...body });

describe("room hours and longest booking", () => {
  it("starts every existing room at 8:00–20:00 with no limit", async () => {
    const rooms = (await call("member", "GET", "/api/rooms")).json();
    for (const room of rooms) expect(room).toMatchObject({ openTime: "8:00", closeTime: "20:00", maxMinutes: null });
  });

  it("lets an admin set a room's hours and longest booking", async () => {
    const res = await hours("admin", { openTime: "9:00", closeTime: "17:00", maxMinutes: 120 });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ openTime: "9:00", closeTime: "17:00", maxMinutes: 120 });
    expect((await call("member", "GET", `/api/rooms/${TRAINING}`)).json()).toMatchObject({ openTime: "9:00", closeTime: "17:00", maxMinutes: 120 });
    const created = await call("admin", "POST", "/api/rooms", { name: "Lab", floor: 1, capacity: 6, openTime: "10:00", closeTime: "12:30", maxMinutes: 30 });
    expect(created.json()).toMatchObject({ openTime: "10:00", closeTime: "12:30", maxMinutes: 30 });
  });

  it("keeps a room's hours when an edit leaves them out", async () => {
    await hours("admin", { openTime: "9:00", closeTime: "17:00", maxMinutes: 120 });
    expect((await hours("admin", { openTime: undefined, closeTime: undefined, maxMinutes: undefined, capacity: 18 })).json()).toMatchObject({
      capacity: 18, openTime: "9:00", closeTime: "17:00", maxMinutes: 120,
    });
    expect((await hours("admin", { maxMinutes: null })).json()).toMatchObject({ maxMinutes: null });
  });

  it("refuses hours and limits that don't make sense", async () => {
    for (const bad of [
      { openTime: "7:30", closeTime: "17:00" },
      { openTime: "9:00", closeTime: "20:30" },
      { openTime: "9:15", closeTime: "17:00" },
      { openTime: "17:00", closeTime: "9:00" },
      { openTime: "9:00", closeTime: "9:00" },
      { maxMinutes: 0 },
      { maxMinutes: 45 },
      { maxMinutes: 750 },
      { maxMinutes: "2h" },
    ]) {
      const res = await hours("admin", bad);
      expect(res.statusCode, JSON.stringify(bad)).toBe(400);
      expect(res.json().error).toBeTruthy();
    }
    expect((await call("member", "GET", `/api/rooms/${TRAINING}`)).json()).toMatchObject({ openTime: "8:00", closeTime: "20:00", maxMinutes: null });
  });

  it("lets only admins change hours", async () => {
    expect((await hours("member", { openTime: "9:00", closeTime: "17:00", maxMinutes: 120 })).statusCode).toBe(403);
    expect((await call("member", "GET", `/api/rooms/${TRAINING}`)).json()).toMatchObject({ openTime: "8:00", closeTime: "20:00", maxMinutes: null });
  });

  it("refuses bookings outside the room's hours, for members and admins", async () => {
    await hours("admin", { openTime: "9:00", closeTime: "17:00", maxMinutes: 120 });
    for (const [who, start, end] of [["member", "8:30", "9:30"], ["member", "16:00", "17:30"], ["admin", "8:00", "9:00"]]) {
      const res = await book(who, TRAINING, start, end);
      expect(res.statusCode, `${who} ${start}-${end}`).toBe(400);
      expect(res.json().error).toBe("Training is open 9:00–17:00.");
    }
    expect((await book("member", TRAINING, "9:00", "10:00")).statusCode).toBe(201);
    expect((await book("member", TRAINING, "16:00", "17:00")).statusCode).toBe(201);
  });

  it("refuses bookings longer than the room's limit and accepts exactly the limit", async () => {
    await hours("admin", { openTime: "9:00", closeTime: "17:00", maxMinutes: 120 });
    const long = await book("member", TRAINING, "10:00", "12:30");
    expect(long.statusCode).toBe(400);
    expect(long.json().error).toBe("Training can be booked for at most 2 hours.");
    expect((await book("admin", TRAINING, "13:00", "15:30")).statusCode).toBe(400);
    expect((await book("member", TRAINING, "10:00", "12:00")).statusCode).toBe(201);
    await hours("admin", { maxMinutes: 90 });
    expect((await book("member", TRAINING, "13:00", "15:00")).json().error).toBe("Training can be booked for at most 1½ hours.");
  });

  it("keeps bookings made before the hours changed and marks those now outside them for admins", async () => {
    const early = (await book("member", TRAINING, "8:00", "9:00")).json();
    const middle = (await book("member", TRAINING, "12:00", "13:00")).json();
    const late = (await book("member2", TRAINING, "16:30", "18:00")).json();
    const other = (await book("member", 1, "8:00", "9:00")).json();
    await hours("admin", { openTime: "9:00", closeTime: "17:00", maxMinutes: 120 });
    const all = (await call("admin", "GET", "/api/bookings")).json() as { id: number; outsideHours: boolean }[];
    expect(all.map((b) => b.id).sort()).toEqual([early.id, middle.id, late.id, other.id].sort());
    const flag = Object.fromEntries(all.map((b) => [b.id, b.outsideHours]));
    expect(flag).toEqual({ [early.id]: true, [middle.id]: false, [late.id]: true, [other.id]: false });
    expect((await call("member", "GET", "/api/bookings/mine")).json()).toHaveLength(3);
  });
});
