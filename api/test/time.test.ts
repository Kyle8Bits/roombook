import { describe, expect, it } from "vitest";
import { isDate, overlaps } from "../src/time.js";
import { testApp } from "./helpers.js";

describe("time rules", () => {
  it("knows dates that don't exist", () => {
    expect(isDate("2026-02-28")).toBe(true);
    expect(isDate("2028-02-29")).toBe(true);
    for (const d of ["2026-02-29", "2026-02-30", "2026-04-31", "2026-13-01", "2026-00-10"]) expect(isDate(d), d).toBe(false);
  });

  it("compares times as times: 9:30 is before 10:00", () => {
    expect(overlaps({ start: "9:00", end: "10:30" }, { start: "9:30", end: "10:00" })).toBe(true);
    expect(overlaps({ start: "9:00", end: "10:00" }, { start: "10:00", end: "11:00" })).toBe(false);
  });

  it("refuses an overlapping booking before 10:00 and a booking on a date that doesn't exist", async () => {
    const { book } = await testApp();
    expect((await book("member", 1, "9:00", "10:30")).statusCode).toBe(201);
    expect((await book("member2", 1, "9:30", "10:00")).statusCode).toBe(409);
    expect((await book("member2", 1, "10:30", "11:00")).statusCode).toBe(201);
    expect((await book("member", 2, "10:00", "11:00", "2026-02-30")).statusCode).toBe(400);
  });
});
