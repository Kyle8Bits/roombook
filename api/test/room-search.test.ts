import { beforeEach, describe, expect, it } from "vitest";
import { testApp } from "./helpers.js";

// Seeded rooms: Board room (floor 3, 12), Focus 1 (2, 2), Focus 2 (2, 2), Training (1, 20).
const DATE = "2026-03-02";
let t: Awaited<ReturnType<typeof testApp>>;
beforeEach(async () => {
  t = await testApp();
});

const find = (query: string, who = "member") => t.call(who, "GET", `/api/rooms?${query}`);
const names = async (query: string, who = "member") => (await find(query, who)).json().map((r: { name: string }) => r.name);
const book = (roomId: number, start: string, end: string, date = DATE) => t.book("member", roomId, start, end, date);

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
    const cases: [string, string][] = [
      [`date=${DATE}&start=10:00`, "To find free rooms, also give an end time."],
      ["start=10:00&end=11:00", "To find free rooms, also give a date."],
      [`end=11:00`, "To find free rooms, also give a date and a start time."],
      [`date=${DATE}&start=11:00&end=10:00`, "The end time must be after the start time."],
      [`date=${DATE}&start=7:00&end=9:00`, "Bookings must be between 8:00 and 20:00."],
      [`date=${DATE}&start=10:15&end=11:00`, "Times must be on the hour or half hour."],
      ["date=2026-13-45&start=10:00&end=11:00", "Give the date as YYYY-MM-DD."],
      ["date=2026-02-30&start=10:00&end=11:00", "Give the date as YYYY-MM-DD."],
      ["minCapacity=0", "The minimum capacity must be a whole number of at least 1."],
      ["minCapacity=two", "The minimum capacity must be a whole number of at least 1."],
      ["floor=1.5", "The floor must be a whole number."],
    ];
    for (const [query, message] of cases) {
      const res = await find(query);
      expect(res.statusCode, query).toBe(400);
      expect(res.json().error, query).toBe(message);
    }
  });

  it("refuses a filter given twice instead of ignoring it", async () => {
    for (const query of ["q=zzz&q=focus", "minCapacity=5&minCapacity=abc", "floor=2&floor=3", `date=${DATE}&start=10:00&end=11:00&start=12:00`]) {
      const res = await find(query);
      expect(res.statusCode, query).toBe(400);
      expect(res.json().error, query).toBe("Give each filter once.");
    }
  });

  it("needs a signed-in user", async () => {
    expect((await t.call(null, "GET", "/api/rooms?q=focus")).statusCode).toBe(401);
  });
});
