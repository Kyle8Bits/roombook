import Database from "better-sqlite3";
import type { FastifyInstance } from "fastify";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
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

describe("room hours and longest booking", () => {
  const TRAINING = 4;
  const room = { name: "Training", floor: 1, capacity: 20 };
  const setTraining = (who = "admin", extra: object = { opens: "9:00", closes: "17:00", maxMinutes: 120 }) =>
    call(who, "PUT", `/api/rooms/${TRAINING}`, { ...room, ...extra });

  it("opens every existing room 8:00–20:00 with no limit", async () => {
    const rooms = (await call("member", "GET", "/api/rooms")).json();
    expect(rooms).toHaveLength(4);
    for (const r of rooms) expect(r).toMatchObject({ opens: "8:00", closes: "20:00", maxMinutes: null });
    expect((await call("member", "GET", `/api/rooms/${TRAINING}`)).json()).toMatchObject({ opens: "8:00", closes: "20:00", maxMinutes: null });
  });

  it("gives a new room the default hours, or the ones sent", async () => {
    const plain = await call("admin", "POST", "/api/rooms", { name: "Lab", floor: 1, capacity: 6 });
    expect(plain.json()).toMatchObject({ opens: "8:00", closes: "20:00", maxMinutes: null });
    const set = await call("admin", "POST", "/api/rooms", { name: "Lab 2", floor: 1, capacity: 6, opens: "9:30", closes: "18:00", maxMinutes: 90 });
    expect(set.statusCode).toBe(201);
    expect(set.json()).toMatchObject({ opens: "9:30", closes: "18:00", maxMinutes: 90 });
  });

  it("lets an admin set the hours and keeps them when an edit leaves them out", async () => {
    const res = await setTraining();
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: TRAINING, opens: "9:00", closes: "17:00", maxMinutes: 120, notFitting: 0 });
    const edit = await call("admin", "PUT", `/api/rooms/${TRAINING}`, { ...room, capacity: 24 });
    expect(edit.json()).toMatchObject({ capacity: 24, opens: "9:00", closes: "17:00", maxMinutes: 120 });
    expect((await setTraining("admin", { maxMinutes: null })).json()).toMatchObject({ opens: "9:00", maxMinutes: null });
  });

  it("refuses bad hours and limits with a message, and members", async () => {
    const hoursError = "Opening and closing must be on the hour or half hour, from 8:00 to 20:00.";
    const limitError = "The longest booking must be from 30 minutes to 12 hours in half-hour steps.";
    const cases: [object, string][] = [
      [{ opens: "12:00", closes: "12:00" }, "Closing must be after opening."],
      [{ opens: "13:00", closes: "12:00" }, "Closing must be after opening."],
      [{ opens: "7:30" }, hoursError],
      [{ closes: "20:30" }, hoursError],
      [{ opens: "9:15" }, hoursError],
      [{ maxMinutes: 0 }, limitError],
      [{ maxMinutes: 45 }, limitError],
      [{ maxMinutes: 750 }, limitError],
    ];
    for (const [extra, error] of cases) {
      const res = await setTraining("admin", extra);
      expect(res.statusCode, JSON.stringify(extra)).toBe(400);
      expect(res.json().error).toBe(error);
    }
    const post = await call("admin", "POST", "/api/rooms", { name: "Lab", floor: 1, capacity: 6, opens: "18:00", closes: "9:00" });
    expect(post.json().error).toBe("Closing must be after opening.");
    expect((await setTraining("member")).statusCode).toBe(403);
    expect((await call("member", "GET", `/api/rooms/${TRAINING}`)).json()).toMatchObject({ opens: "8:00", maxMinutes: null });
  });

  it("refuses bookings outside the opening hours", async () => {
    await setTraining();
    for (const [start, end] of [["8:30", "10:00"], ["16:00", "17:30"]]) {
      const res = await book("member", TRAINING, start, end);
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe("Training is open 9:00–17:00.");
    }
    expect((await book("member", TRAINING, "9:00", "11:00", "2026-03-02")).statusCode).toBe(201);
    expect((await book("member", TRAINING, "15:00", "17:00", "2026-03-03")).statusCode).toBe(201);
  });

  it("gives the room's own hours when a booking is also outside 8:00–20:00", async () => {
    await setTraining();
    const cases: [number, string, string, string][] = [
      [1, "7:30", "9:00", "Board room is open 8:00–20:00."],
      [1, "19:30", "20:30", "Board room is open 8:00–20:00."],
      [TRAINING, "19:30", "20:30", "Training is open 9:00–17:00."],
    ];
    for (const [roomId, start, end, error] of cases) {
      const res = await book("member", roomId, start, end);
      expect(res.statusCode, `${start}–${end}`).toBe(400);
      expect(res.json().error).toBe(error);
    }
  });

  it("refuses bookings longer than the limit, admins too", async () => {
    await setTraining();
    const res = await book("admin", TRAINING, "9:00", "11:30");
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("Training can be booked for at most 2 hours.");
    await setTraining("admin", { maxMinutes: 90 });
    expect((await book("member", TRAINING, "9:00", "11:00")).json().error).toBe("Training can be booked for at most 1 hour 30 minutes.");
    await setTraining("admin", { maxMinutes: 30 });
    expect((await book("member", TRAINING, "9:00", "10:00")).json().error).toBe("Training can be booked for at most 30 minutes.");
    await setTraining("admin", { maxMinutes: 60 });
    expect((await book("member", TRAINING, "9:00", "10:00")).statusCode).toBe(201);
  });

  it("keeps existing bookings when the rules change and flags upcoming ones that no longer fit", async () => {
    const early = (await book("member", TRAINING, "8:00", "9:00", "2030-03-04")).json();
    const long = (await book("member", TRAINING, "10:00", "13:00", "2030-03-05")).json();
    const fine = (await book("member", TRAINING, "9:00", "11:00", "2030-03-06")).json();
    const both = (await book("member", TRAINING, "8:00", "11:00", "2030-03-07")).json();
    const past = (await book("member", TRAINING, "8:00", "12:00", "2020-01-06")).json();
    const elsewhere = (await book("member", 1, "8:00", "12:00", "2030-03-04")).json();

    expect((await setTraining()).json().notFitting).toBe(3);

    const all = (await call("admin", "GET", "/api/bookings")).json() as { id: number; start: string; end: string; misfit: string | null }[];
    expect(all).toHaveLength(6);
    const listed = (id: number) => all.find((b) => b.id === id);
    expect(listed(early.id)).toMatchObject({ start: "8:00", end: "9:00", misfit: "hours" });
    expect(listed(long.id)).toMatchObject({ start: "10:00", end: "13:00", misfit: "limit", roomMaxMinutes: 120 });
    expect(listed(fine.id)?.misfit).toBeNull();
    expect(listed(both.id)?.misfit).toBe("hours");
    expect(listed(past.id)).toMatchObject({ start: "8:00", end: "12:00", misfit: null });
    expect(listed(elsewhere.id)).toMatchObject({ misfit: null, roomMaxMinutes: null });
    for (const b of all) for (const field of ["opens", "closes", "maxMinutes"]) expect(b).not.toHaveProperty(field);

    const mine = (await call("member", "GET", "/api/bookings/mine")).json();
    expect(mine).toHaveLength(6);
    for (const b of mine) expect(b).not.toHaveProperty("misfit");
    expect((await call("member", "GET", `/api/rooms/${TRAINING}/bookings?date=2030-03-04`)).json()[0]).not.toHaveProperty("misfit");

    expect((await setTraining("admin", { opens: "8:00", closes: "20:00", maxMinutes: null })).json().notFitting).toBe(0);
  });

  it("counts a booking for today as upcoming only until it ends", async () => {
    // Before the real date, so the sessions made at sign-in are still valid.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 2, 4, 15, 0));
    try {
      const ended = (await book("member", TRAINING, "8:00", "9:00", "2026-03-04")).json();
      const later = (await book("member", TRAINING, "16:00", "17:30", "2026-03-04")).json();

      expect((await setTraining("admin", { opens: "9:00", closes: "17:00", maxMinutes: 60 })).json().notFitting).toBe(1);
      const all = (await call("admin", "GET", "/api/bookings")).json() as { id: number; misfit: string | null }[];
      expect(all.find((b) => b.id === ended.id)?.misfit).toBeNull();
      expect(all.find((b) => b.id === later.id)?.misfit).toBe("hours");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("migration 002", () => {
  it("keeps the bookings a database already has", () => {
    const dir = mkdtempSync(join(tmpdir(), "roombook-"));
    const path = join(dir, "old.db");
    const old = new Database(path);
    old.exec(readFileSync(new URL("../migrations/001-init.sql", import.meta.url), "utf8"));
    old.exec("CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now')))");
    old.exec("INSERT INTO schema_migrations (name) VALUES ('001-init.sql')");
    old.exec("INSERT INTO users (email, name, role, password_hash) VALUES ('m@test.local', 'M', 'member', 'x')");
    old.exec(`INSERT INTO bookings (room_id, user_id, date, start_time, end_time) VALUES
      (4, 1, '2030-03-04', '8:00', '9:00'), (4, 1, '2030-03-04', '19:30', '20:00')`);
    const before = old.prepare("SELECT * FROM bookings ORDER BY id").all();
    old.close();

    const migrated = openDb(path);
    expect(migrated.prepare("SELECT * FROM bookings ORDER BY id").all()).toEqual(before);
    expect(migrated.prepare("SELECT opens, closes, max_minutes FROM rooms").all()).toEqual(
      Array(4).fill({ opens: 480, closes: 1200, max_minutes: null }),
    );
    migrated.close();
    rmSync(dir, { recursive: true });
  });
});
