import type { FastifyInstance } from "fastify";
import { beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { hashPassword } from "../src/auth.js";
import { openDb } from "../src/db.js";

// Seeded rooms: Board room (floor 3, 12), Focus 1 (2, 2), Focus 2 (2, 2), Training (1, 20).
let app: FastifyInstance;
const cookies: Record<string, string> = {};
const PASSWORD = "test-password";
const DATE = "2026-03-02";

beforeEach(async () => {
  const db = openDb(":memory:");
  const add = db.prepare("INSERT INTO users (email, name, role, password_hash) VALUES (?, ?, ?, ?)");
  add.run("admin@test.local", "Ada Admin", "admin", hashPassword(PASSWORD));
  add.run("member@test.local", "Mai Member", "member", hashPassword(PASSWORD));
  app = buildApp(db, { secret: "test-secret" });
  await app.ready();
  for (const who of ["admin", "member"]) {
    const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: `${who}@test.local`, password: PASSWORD } });
    cookies[who] = String(res.headers["set-cookie"]).split(";")[0];
  }
});

const find = (query: string, who = "member") => app.inject({ method: "GET", url: `/api/rooms?${query}`, headers: { cookie: cookies[who] } });
const names = async (query: string, who = "member") => (await find(query, who)).json().map((r: { name: string }) => r.name);
const book = (roomId: number, start: string, end: string, date = DATE) =>
  app.inject({ method: "POST", url: "/api/bookings", payload: { roomId, date, start, end }, headers: { cookie: cookies.member } });

describe("finding rooms", () => {
  it("searches by name, ignoring case", async () => {
    expect(await names("q=focus")).toEqual(["Focus 1", "Focus 2"]);
    expect(await names("q=BOARD")).toEqual(["Board room"]);
    expect(await names("q=%25")).toEqual([]);
  });

  it("keeps rooms with at least the given capacity", async () => {
    expect(await names("minCapacity=12")).toEqual(["Board room", "Training"]);
    expect(await names("minCapacity=13")).toEqual(["Training"]);
  });

  it("keeps rooms on the given floor", async () => {
    expect(await names("floor=2")).toEqual(["Focus 1", "Focus 2"]);
    expect(await names("floor=9")).toEqual([]);
  });

  it("keeps rooms with no booking overlapping the slot; touching bookings and other days don't count", async () => {
    expect((await book(1, "10:00", "11:00")).statusCode).toBe(201); // Board room: overlaps 10:30–12:00
    expect((await book(2, "12:00", "13:00")).statusCode).toBe(201); // Focus 1: touches the end
    expect((await book(3, "9:00", "10:30")).statusCode).toBe(201); // Focus 2: touches the start
    expect((await book(4, "10:30", "12:00", "2026-03-03")).statusCode).toBe(201); // Training: another day
    expect(await names(`date=${DATE}&start=10:30&end=12:00`)).toEqual(["Focus 1", "Focus 2", "Training"]);
    expect(await names(`date=${DATE}&start=11:30&end=12:30`)).toEqual(["Board room", "Focus 2", "Training"]);
  });

  it("compares times as times, not text: 9:30 is before 10:00", async () => {
    expect((await book(1, "9:30", "11:00")).statusCode).toBe(201);
    expect(await names(`date=${DATE}&start=9:00&end=10:00`)).not.toContain("Board room");
    expect(await names(`date=${DATE}&start=8:00&end=9:30`)).toContain("Board room");
  });

  it("combines the filters", async () => {
    await book(4, "14:00", "15:00");
    expect(await names("q=o&minCapacity=2&floor=2")).toEqual(["Focus 1", "Focus 2"]);
    expect(await names(`minCapacity=10&date=${DATE}&start=14:00&end=14:30`)).toEqual(["Board room"]);
    expect(await names(`q=training&date=${DATE}&start=14:00&end=14:30`)).toEqual([]);
  });

  it("lists every room when no filter is given, also with empty values", async () => {
    expect(await names("")).toEqual(["Board room", "Focus 1", "Focus 2", "Training"]);
    expect(await names("q=&minCapacity=&floor=&date=&start=&end=")).toEqual(["Board room", "Focus 1", "Focus 2", "Training"]);
  });

  it("works the same for admins", async () => {
    expect(await names("q=focus&floor=2", "admin")).toEqual(["Focus 1", "Focus 2"]);
  });

  it("refuses bad filter values with a message", async () => {
    for (const query of [
      `date=${DATE}&start=10:00`,
      "start=10:00&end=11:00",
      `date=${DATE}&start=11:00&end=10:00`,
      `date=${DATE}&start=7:00&end=9:00`,
      `date=${DATE}&start=10:15&end=11:00`,
      "date=2026-13-45&start=10:00&end=11:00",
      "minCapacity=0",
      "minCapacity=two",
      "floor=1.5",
    ]) {
      const res = await find(query);
      expect(res.statusCode, query).toBe(400);
      expect(res.json().error, query).toMatch(/\w/);
    }
  });

  it("needs a signed-in user", async () => {
    expect((await app.inject({ method: "GET", url: "/api/rooms?q=focus" })).statusCode).toBe(401);
  });
});
