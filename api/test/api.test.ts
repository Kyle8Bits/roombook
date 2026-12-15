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

describe("opening hours and longest booking", () => {
  const TRAINING = 4;
  const training = { name: "Training", floor: 1, capacity: 20, opens: "9:00", closes: "17:00", maxMinutes: 120 };
  const setTraining = (who = "admin", body: object = training) => call(who, "PUT", `/api/rooms/${TRAINING}`, body);

  it("lets admins set a room's hours and longest booking, and members can read them", async () => {
    expect((await setTraining("member")).statusCode).toBe(403);
    const saved = await setTraining();
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({ opens: "9:00", closes: "17:00", maxMinutes: 120 });
    expect((await call("member", "GET", `/api/rooms/${TRAINING}`)).json()).toMatchObject({ opens: "9:00", closes: "17:00", maxMinutes: 120 });
    const noLimit = await setTraining("admin", { ...training, maxMinutes: null });
    expect(noLimit.json()).toMatchObject({ opens: "9:00", closes: "17:00", maxMinutes: null });
  });

  it("refuses settings that make no sense", async () => {
    const bad = [
      { opens: "9:15" },
      { opens: "7:30" },
      { closes: "20:30" },
      { opens: "17:00", closes: "17:00" },
      { opens: "17:00", closes: "9:00" },
      { maxMinutes: 45 },
      { maxMinutes: 0 },
      { maxMinutes: "2h" },
    ];
    for (const change of bad) {
      const res = await setTraining("admin", { ...training, ...change });
      expect(res.statusCode, JSON.stringify(change)).toBe(400);
      expect(res.json().error).toBeTruthy();
    }
    expect((await call("admin", "GET", `/api/rooms/${TRAINING}`)).json()).toMatchObject({ opens: "8:00", closes: "20:00", maxMinutes: null });
  });

  it("stores hours as H:MM whatever leading zeros they were sent with", async () => {
    const saved = await setTraining("admin", { ...training, opens: "09:00", closes: "17:00" });
    expect(saved.json()).toMatchObject({ opens: "9:00", closes: "17:00" });
    expect((await book("member", TRAINING, "8:30", "10:00")).json().error).toBe("Training is open 9:00–17:00.");
  });

  it("refuses empty hours instead of keeping the old ones", async () => {
    for (const change of [{ opens: null }, { closes: null }]) {
      expect((await setTraining("admin", { ...training, ...change })).statusCode, JSON.stringify(change)).toBe(400);
    }
  });

  it("keeps today's rules for existing rooms: 8:00 to 20:00 and no limit", async () => {
    const rooms = (await call("member", "GET", "/api/rooms")).json();
    for (const room of rooms) expect(room).toMatchObject({ opens: "8:00", closes: "20:00", maxMinutes: null });
    expect((await book("member", 1, "8:00", "20:00")).statusCode).toBe(201);
  });

  it("refuses bookings outside the room's opening hours", async () => {
    await setTraining();
    const early = await book("member", TRAINING, "8:30", "10:00");
    expect(early.statusCode).toBe(400);
    expect(early.json().error).toBe("Training is open 9:00–17:00.");
    expect((await book("member", TRAINING, "16:30", "17:30")).statusCode).toBe(400);
    expect((await book("member", TRAINING, "9:00", "10:00")).statusCode).toBe(201);
    expect((await book("member", TRAINING, "16:00", "17:00")).statusCode).toBe(201);
  });

  it("refuses bookings longer than the room's limit and accepts exactly the limit", async () => {
    await setTraining();
    const long = await book("member", TRAINING, "10:00", "12:30");
    expect(long.statusCode).toBe(400);
    expect(long.json().error).toBe("Training can be booked for at most 2 hours.");
    expect((await book("member", TRAINING, "10:00", "12:00")).statusCode).toBe(201);
  });

  it("keeps bookings made before the hours changed, and marks the ones now outside them for admins", async () => {
    const early = (await book("member", TRAINING, "8:00", "9:30")).json();
    const late = (await book("member", TRAINING, "16:00", "18:00")).json();
    const inside = (await book("member", TRAINING, "12:00", "13:00")).json();
    const otherRoom = (await book("member2", 1, "8:00", "9:00")).json();
    expect((await setTraining()).statusCode).toBe(200);

    const all = (await call("admin", "GET", "/api/bookings")).json() as { id: number; outsideHours: boolean }[];
    expect(all.map((b) => b.id).sort()).toEqual([early.id, late.id, inside.id, otherRoom.id].sort());
    const flag = Object.fromEntries(all.map((b) => [b.id, b.outsideHours]));
    expect(flag).toEqual({ [early.id]: true, [late.id]: true, [inside.id]: false, [otherRoom.id]: false });
    expect((await call("member", "GET", "/api/bookings/mine")).json()).toHaveLength(3);
  });
});
