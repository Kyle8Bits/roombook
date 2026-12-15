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

  it("compares times as times, not as text (9:30 is before 10:00)", async () => {
    expect((await book("member", 1, "9:00", "10:00")).statusCode).toBe(201);
    expect((await book("member2", 1, "9:30", "10:30")).statusCode).toBe(409);
    expect((await book("member2", 1, "09:30", "10:00")).statusCode).toBe(409);
    expect((await call("member2", "POST", "/api/bookings", { roomId: 1, date: "2026-02-23", start: "9:30", end: "10:30", weeks: 2 })).json().clashes)
      .toEqual(["2026-03-02"]);
    expect((await book("member2", 1, "10:00", "11:00")).statusCode).toBe(201);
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
    // The member's own cancellation is gone; the admin's stays, marked, so the member knows.
    expect((await call("member", "GET", "/api/bookings/mine")).json()).toMatchObject([{ id: b.id, cancelledByAdmin: true }]);
  });

  it("shows all bookings to admins only", async () => {
    await book("member", 1, "10:00", "11:00");
    expect((await call("member", "GET", "/api/bookings")).statusCode).toBe(403);
    expect((await call("admin", "GET", "/api/bookings")).json()).toHaveLength(1);
  });
});

describe("weekly series", () => {
  const series = (who: string, roomId: number, start: string, end: string, weeks: unknown, date = "2026-03-02") =>
    call(who, "POST", "/api/bookings", { roomId, date, start, end, weeks });
  const mine = async (who: string) => (await call(who, "GET", "/api/bookings/mine")).json();

  it("books the same room and time on N weeks in a row, as one series", async () => {
    const res = await series("member", 1, "10:00", "11:00", 3);
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.bookings.map((b: { date: string }) => b.date)).toEqual(["2026-03-02", "2026-03-09", "2026-03-16"]);
    const listed = await mine("member");
    expect(listed).toHaveLength(3);
    expect(new Set(listed.map((b: { seriesId: number }) => b.seriesId))).toEqual(new Set([body.seriesId]));
  });

  it("accepts 2 to 8 weeks and refuses anything else", async () => {
    expect((await series("member", 1, "08:00", "09:00", 2)).statusCode).toBe(201);
    expect((await series("member", 2, "08:00", "09:00", 8)).statusCode).toBe(201);
    for (const weeks of [0, 1, 9, 2.5, "3"]) {
      const res = await series("member", 3, "08:00", "09:00", weeks);
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe("Repeat for 2 to 8 weeks.");
    }
    expect(await mine("member")).toHaveLength(10);
  });

  it("books nothing when any week clashes, and names every clashing date", async () => {
    expect((await book("member2", 1, "10:00", "11:00", "2026-03-09")).statusCode).toBe(201);
    expect((await book("member2", 1, "10:30", "12:00", "2026-03-23")).statusCode).toBe(201);
    const res = await series("member", 1, "10:00", "11:00", 4);
    expect(res.statusCode).toBe(409);
    expect(res.json().clashes).toEqual(["2026-03-09", "2026-03-23"]);
    expect(res.json().error).toContain("2026-03-09");
    expect(res.json().error).toContain("2026-03-23");
    expect(res.json().error).not.toContain("2026-03-16");
    expect(await mine("member")).toEqual([]);
  });

  it("refuses dates that don't exist instead of moving the booking to another day", async () => {
    for (const date of ["2026-02-30", "2026-04-31", "2026-02-29"]) {
      const res = await book("member", 1, "10:00", "11:00", date);
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe("Choose a date.");
      expect((await series("member", 1, "10:00", "11:00", 2, date)).statusCode).toBe(400);
    }
    expect((await series("member", 1, "10:00", "11:00", 2, "9999-12-27")).statusCode).toBe(400);
    expect((await book("member", 1, "10:00", "11:00", "2028-02-29")).json().date).toBe("2028-02-29");
    expect(await mine("member")).toHaveLength(1);
  });

  it("treats weeks: null as no repeat", async () => {
    const res = await series("member", 1, "10:00", "11:00", null);
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ date: "2026-03-02", seriesId: null });
  });

  it("lets the member cancel one date and keep the rest", async () => {
    const { bookings } = (await series("member", 1, "10:00", "11:00", 3)).json();
    expect((await call("member", "DELETE", `/api/bookings/${bookings[1].id}`)).statusCode).toBe(204);
    expect((await mine("member")).map((b: { date: string }) => b.date)).toEqual(["2026-03-02", "2026-03-16"]);
    // The freed date can be booked again.
    expect((await book("member2", 1, "10:00", "11:00", "2026-03-09")).statusCode).toBe(201);
  });

  it("lets the owner or an admin cancel the whole series, nobody else", async () => {
    const a = (await series("member", 1, "10:00", "11:00", 2)).json();
    const b = (await series("member", 2, "10:00", "11:00", 2)).json();
    expect((await call("member2", "DELETE", `/api/bookings/series/${a.seriesId}`)).statusCode).toBe(403);
    expect((await call("member", "DELETE", `/api/bookings/series/${a.seriesId}`)).statusCode).toBe(204);
    expect((await mine("member")).map((x: { roomId: number }) => x.roomId)).toEqual([2, 2]);
    expect((await call("member", "DELETE", `/api/bookings/series/${a.seriesId}`)).statusCode).toBe(404);
    expect((await call("admin", "DELETE", `/api/bookings/series/${b.seriesId}`)).statusCode).toBe(204);
    expect((await call("admin", "GET", "/api/bookings")).json()).toEqual([]);
  });

  it("shows the member which bookings an admin cancelled", async () => {
    const one = (await book("member", 3, "09:00", "10:00")).json();
    const s = (await series("member", 1, "10:00", "11:00", 2)).json();
    const own = (await book("member", 4, "09:00", "10:00")).json();
    await call("admin", "DELETE", `/api/bookings/${one.id}`);
    await call("admin", "DELETE", `/api/bookings/series/${s.seriesId}`);
    await call("member", "DELETE", `/api/bookings/${own.id}`);
    const listed = await mine("member");
    expect(listed).toHaveLength(3);
    expect(listed.every((b: { cancelledByAdmin: boolean }) => b.cancelledByAdmin === true)).toBe(true);
    // Cancelled bookings no longer hold the room or show to anyone else.
    expect((await call("member", "GET", "/api/rooms/1/bookings?date=2026-03-02")).json()).toEqual([]);
    expect((await call("admin", "GET", "/api/bookings")).json()).toEqual([]);
    expect((await book("member2", 1, "10:00", "11:00")).statusCode).toBe(201);
    // An admin-cancelled booking can't be cancelled again.
    expect((await call("member", "DELETE", `/api/bookings/${one.id}`)).statusCode).toBe(404);
  });
});
