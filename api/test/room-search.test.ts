import type { FastifyInstance } from "fastify";
import { beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { hashPassword } from "../src/auth.js";
import { openDb } from "../src/db.js";

// Seeded rooms: Board room (floor 3, 12), Focus 1 (2, 2), Focus 2 (2, 2), Training (1, 20).
let app: FastifyInstance;
const cookies: Record<string, string> = {};
const PASSWORD = "test-password";

beforeEach(async () => {
  const db = openDb(":memory:");
  const add = db.prepare("INSERT INTO users (email, name, role, password_hash) VALUES (?, ?, ?, ?)");
  const hash = hashPassword(PASSWORD);
  add.run("admin@test.local", "Ada Admin", "admin", hash);
  add.run("member@test.local", "Mai Member", "member", hash);
  app = buildApp(db, { secret: "test-secret" });
  await app.ready();
  for (const who of ["admin", "member"]) {
    const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: `${who}@test.local`, password: PASSWORD } });
    cookies[who] = String(res.headers["set-cookie"]).split(";")[0];
  }
});

const search = (who: string, query: string) => app.inject({ method: "GET", url: `/api/rooms?${query}`, headers: { cookie: cookies[who] } });
const names = async (who: string, query: string) => (await search(who, query)).json().map((r: { name: string }) => r.name);
const book = (roomId: number, start: string, end: string, date = "2026-03-02") =>
  app.inject({ method: "POST", url: "/api/bookings", payload: { roomId, date, start, end }, headers: { cookie: cookies.member } });

describe("finding a room", () => {
  it("searches by part of the name, ignoring case", async () => {
    expect(await names("member", "name=FOCUS")).toEqual(["Focus 1", "Focus 2"]);
    expect(await names("member", "name=%20room%20")).toEqual(["Board room"]);
  });

  it("keeps rooms with at least the minimum capacity", async () => {
    expect(await names("member", "minCapacity=12")).toEqual(["Board room", "Training"]);
    expect(await names("member", "minCapacity=13")).toEqual(["Training"]);
  });

  it("keeps rooms on the chosen floor", async () => {
    expect(await names("member", "floor=2")).toEqual(["Focus 1", "Focus 2"]);
    expect(await names("member", "floor=4")).toEqual([]);
  });

  it("keeps rooms with no booking overlapping the slot on that date", async () => {
    await book(1, "10:00", "11:00"); // Board room
    await book(2, "11:00", "12:00"); // Focus 1: touches the slot's end, so still free
    await book(3, "10:00", "11:00", "2026-03-03"); // Focus 2: another day
    await book(4, "9:00", "10:30"); // Training: overlaps the slot's start
    expect(await names("member", "date=2026-03-02&start=10:00&end=11:00")).toEqual(["Focus 1", "Focus 2"]);
    expect(await names("member", "date=2026-03-02&start=8:00&end=9:00")).toEqual(["Board room", "Focus 1", "Focus 2", "Training"]);
  });

  it("combines every filter", async () => {
    await book(2, "10:00", "11:00"); // Focus 1 busy
    expect(await names("member", "name=focus&floor=2&minCapacity=2&date=2026-03-02&start=10:30&end=11:00")).toEqual(["Focus 2"]);
    expect(await names("member", "name=focus&minCapacity=3")).toEqual([]);
  });

  it("gives admins the same results as members", async () => {
    await book(1, "10:00", "11:00");
    const query = "minCapacity=10&date=2026-03-02&start=10:00&end=12:00";
    expect(await names("admin", query)).toEqual(["Training"]);
    expect(await names("member", query)).toEqual(["Training"]);
  });

  it("explains a slot or number it can't use", async () => {
    const backwards = await search("member", "date=2026-03-02&start=11:00&end=10:00");
    expect(backwards.statusCode).toBe(400);
    expect(backwards.json().error).toBe("The end time must be after the start time.");
    expect((await search("member", "date=2026-03-02&start=10:00")).json().error).toBe("To find free rooms, choose a date, a start and an end time.");
    expect((await search("member", "date=2026-13-40&start=10:00&end=11:00")).statusCode).toBe(400);
    expect((await search("member", "minCapacity=two")).json().error).toBe("The number of people must be a whole number of at least 1.");
    expect((await search("member", "floor=1.5")).json().error).toBe("The floor must be a whole number.");
  });

  it("needs a signed-in user", async () => {
    expect((await app.inject({ method: "GET", url: "/api/rooms?name=focus" })).statusCode).toBe(401);
  });
});

describe("finding a room: values it can't use (review round)", () => {
  it("refuses a filter given twice instead of failing", async () => {
    const twice = await search("member", "name=a&name=b");
    expect(twice.statusCode).toBe(400);
    expect(twice.json().error).toBe("Give each filter once.");
  });

  it("refuses a minimum capacity below 1", async () => {
    expect((await search("member", "minCapacity=0")).json().error).toBe("The number of people must be a whole number of at least 1.");
    expect((await search("member", "minCapacity=-5")).statusCode).toBe(400);
  });

  it("refuses a date that doesn't exist", async () => {
    const res = await search("member", "date=2026-02-30&start=10:00&end=11:00");
    expect(res.statusCode).toBe(400);
  });
});

describe("booking clashes before 10:00 (review round)", () => {
  it("refuses a booking that overlaps one starting before 10:00", async () => {
    expect((await book(1, "8:00", "9:30")).statusCode).toBe(201);
    expect((await book(1, "9:00", "10:00")).statusCode).toBe(409);
    expect((await book(1, "9:30", "10:00")).statusCode).toBe(201);
  });
});

describe("finding a room: other parameters (second review round)", () => {
  it("ignores a repeated parameter that isn't a filter", async () => {
    expect(await names("member", "name=focus&ref=a&ref=b")).toEqual(["Focus 1", "Focus 2"]);
  });
});
