import { describe, expect, it } from "vitest";
import { isDate, overlaps } from "../src/time.js";

describe("time rules", () => {
  it("sees an overlap when one range starts before 10:00", () => {
    expect(overlaps({ start: "8:00", end: "9:30" }, { start: "9:00", end: "10:00" })).toBe(true);
    expect(overlaps({ start: "9:00", end: "10:30" }, { start: "10:00", end: "11:00" })).toBe(true);
  });

  it("still lets touching ranges through", () => {
    expect(overlaps({ start: "9:00", end: "9:30" }, { start: "9:30", end: "10:00" })).toBe(false);
    expect(overlaps({ start: "9:30", end: "10:00" }, { start: "10:00", end: "11:00" })).toBe(false);
  });

  it("accepts only dates that exist", () => {
    expect(isDate("2028-02-29")).toBe(true);
    expect(isDate("2026-02-30")).toBe(false);
    expect(isDate("2026-04-31")).toBe(false);
  });
});
