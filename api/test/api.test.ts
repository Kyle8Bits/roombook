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
const training = { name: "Training", floor: 1, capacity: 20 };
const setRules = (opens: unknown, closes: unknown, maxMinutes: unknown, who = "admin") =>
  call(who, "PUT", `/api/rooms/${TRAINING}`, { ...training, opens, closes, maxMinutes });
const rules = async (id = TRAINING) => {
  const { opens, closes, maxMinutes } = (await call("member", "GET", `/api/rooms/${id}`)).json();
  return { opens, closes, maxMinutes };
};
const DEFAULT_RULES = { opens: "8:00", closes: "20:00", maxMinutes: null };

describe("room hours and longest booking", () => {
  it("gives the seeded rooms today's hours and no limit", async () => {
    for (const id of [1, 2, 3, 4]) expect(await rules(id)).toEqual(DEFAULT_RULES);
  });

  it("lets only admins set them, when adding or editing a room", async () => {
    expect((await setRules("9:00", "17:00", 120, "member")).statusCode).toBe(403);
    expect(await rules()).toEqual(DEFAULT_RULES);
    expect((await setRules("9:00", "17:00", 120)).json()).toMatchObject({ opens: "9:00", closes: "17:00", maxMinutes: 120 });
    expect(await rules()).toEqual({ opens: "9:00", closes: "17:00", maxMinutes: 120 });

    await call("admin", "PUT", `/api/rooms/${TRAINING}`, { ...training, name: "Training A" });
    expect(await rules()).toEqual({ opens: "9:00", closes: "17:00", maxMinutes: 120 });
    await setRules("9:00", "10:00", null);
    expect(await rules()).toEqual({ opens: "9:00", closes: "10:00", maxMinutes: null });

    const lab = { name: "Lab", floor: 1, capacity: 6, opens: "9:30", closes: "12:00", maxMinutes: 60 };
    expect((await call("member", "POST", "/api/rooms", lab)).statusCode).toBe(403);
    expect((await call("admin", "POST", "/api/rooms", lab)).json()).toMatchObject({ opens: "9:30", closes: "12:00", maxMinutes: 60 });
    expect((await call("admin", "POST", "/api/rooms", { name: "Lab 2", floor: 1, capacity: 6 })).json()).toMatchObject(DEFAULT_RULES);
  });

  it("refuses hours that aren't half hours within 8:00–20:00 with closing after opening, and odd limits", async () => {
    const problem = async (opens: unknown, closes: unknown, maxMinutes: unknown) => {
      const res = await setRules(opens, closes, maxMinutes);
      expect(res.statusCode).toBe(400);
      return res.json().error;
    };
    expect(await problem("17:00", "9:00", null)).toBe("The room must close after it opens.");
    expect(await problem("9:00", "9:00", null)).toBe("The room must close after it opens.");
    for (const [opens, closes] of [["7:30", "17:00"], ["9:00", "20:30"], ["9:15", "17:00"], ["9:00", 17]]) {
      expect(await problem(opens, closes, null)).toContain("between 8:00 and 20:00");
    }
    for (const max of [0, -30, 45, 90.5, "60"]) expect(await problem("9:00", "17:00", max)).toContain("longest booking");
    expect(await rules()).toEqual(DEFAULT_RULES);
  });
});

describe("booking within a room's hours and limit", () => {
  it("refuses a booking outside the room's hours, for admins too, and accepts one from opening or up to closing", async () => {
    await setRules("9:00", "17:00", null);
    for (const who of ["member", "admin"]) {
      for (const [start, end] of [["8:30", "9:30"], ["16:30", "17:30"]]) {
        const res = await book(who, TRAINING, start, end);
        expect(res.statusCode).toBe(400);
        expect(res.json().error).toBe("Training is open 9:00–17:00.");
      }
    }
    expect((await book("member", TRAINING, "9:00", "10:00")).statusCode).toBe(201);
    expect((await book("admin", TRAINING, "16:00", "17:00")).statusCode).toBe(201);
  });

  it("checks half hours, then end after start, then the room's hours (not the building's), then its limit", async () => {
    await setRules("9:00", "17:00", 120);
    const problem = async (roomId: number, start: string, end: string) => {
      const res = await book("member", roomId, start, end);
      expect(res.statusCode).toBe(400);
      return res.json().error;
    };
    expect(await problem(TRAINING, "7:15", "6:00")).toBe("Times must be on the hour or half hour.");
    expect(await problem(TRAINING, "7:30", "7:00")).toBe("The end time must be after the start time.");
    expect(await problem(TRAINING, "7:30", "9:30")).toBe("Training is open 9:00–17:00.");
    expect(await problem(TRAINING, "7:00", "12:00")).toBe("Training is open 9:00–17:00.");
    expect(await problem(1, "19:30", "20:30")).toBe("Board room is open 8:00–20:00.");
  });

  it("refuses a booking longer than the room's limit, for admins too, and accepts one at the limit", async () => {
    await setRules("8:00", "20:00", 120);
    for (const who of ["member", "admin"]) {
      const res = await book(who, TRAINING, "10:00", "12:30");
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe("Training can be booked for at most 2 hours.");
    }
    expect((await book("member", TRAINING, "13:00", "15:00")).statusCode).toBe(201);
  });

  it("words the limit in minutes or hours", async () => {
    for (const [max, words] of [[30, "30 minutes"], [60, "1 hour"], [90, "1.5 hours"]] as const) {
      await setRules("8:00", "20:00", max);
      expect((await book("member", TRAINING, "8:00", "12:00")).json().error).toBe(`Training can be booked for at most ${words}.`);
    }
  });

  it("keeps existing bookings when the hours or limit change", async () => {
    const booked = (await book("member", TRAINING, "8:00", "12:00")).json();
    expect((await setRules("9:00", "17:00", 120)).statusCode).toBe(200);
    expect((await call("member", "GET", "/api/bookings/mine")).json()).toEqual([booked]);
    expect((await call("member", "GET", `/api/rooms/${TRAINING}/bookings?date=2026-03-02`)).json()).toMatchObject([{ id: booked.id }]);
    expect((await call("admin", "GET", "/api/bookings")).json()).toMatchObject([{ id: booked.id }]);
  });
});

describe("upcoming bookings that break a room's current rules", () => {
  it("are marked with the reason on the admin list; past bookings and ones within the rules are not", async () => {
    const future = "2099-03-02";
    const outside = (await book("member", TRAINING, "8:00", "9:00", future)).json();
    const tooLong = (await book("member", TRAINING, "10:00", "13:00", future)).json();
    const fine = (await book("member", TRAINING, "14:00", "15:00", future)).json();
    const past = (await book("member", TRAINING, "8:00", "9:00", "2020-03-02")).json();
    await setRules("9:00", "17:00", 120);

    const listed: { id: number; breaksRules: string | null }[] = (await call("admin", "GET", "/api/bookings")).json();
    expect(Object.fromEntries(listed.map((b) => [b.id, b.breaksRules]))).toEqual({
      [outside.id]: "Outside hours: Training is now open 9:00–17:00.",
      [tooLong.id]: "Over the limit: Training can now be booked for at most 2 hours.",
      [fine.id]: null,
      [past.id]: null,
    });
    expect((await call("member", "GET", "/api/bookings/mine")).json()[0]).not.toHaveProperty("breaksRules");
  });
});
