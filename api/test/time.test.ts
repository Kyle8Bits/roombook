import { describe, expect, it } from "vitest";
import { overlaps } from "../src/time.js";

// Times are stored unpadded ("9:00", not "09:00"; see web TimeSelect), so a string comparison
// orders "9:00" after "10:00" and misses real morning clashes. overlaps must compare by minutes.
describe("overlaps", () => {
  it("sees a real overlap that spans the single-digit to double-digit hour boundary", () => {
    expect(overlaps({ start: "9:00", end: "11:00" }, { start: "10:00", end: "12:00" })).toBe(true);
    expect(overlaps({ start: "8:00", end: "10:30" }, { start: "9:30", end: "11:00" })).toBe(true);
    expect(overlaps({ start: "9:30", end: "10:30" }, { start: "10:00", end: "11:00" })).toBe(true);
  });

  it("sees overlaps that stay within the morning and within the afternoon", () => {
    expect(overlaps({ start: "8:00", end: "9:30" }, { start: "8:30", end: "9:00" })).toBe(true);
    expect(overlaps({ start: "13:00", end: "14:00" }, { start: "13:30", end: "15:00" })).toBe(true);
  });

  it("treats touching ranges as not overlapping, across the boundary too", () => {
    expect(overlaps({ start: "9:00", end: "10:00" }, { start: "10:00", end: "11:00" })).toBe(false);
    expect(overlaps({ start: "10:00", end: "11:00" }, { start: "9:00", end: "10:00" })).toBe(false);
  });

  it("treats apart ranges as not overlapping, across the boundary too", () => {
    expect(overlaps({ start: "8:00", end: "9:00" }, { start: "10:00", end: "11:00" })).toBe(false);
    expect(overlaps({ start: "10:00", end: "11:00" }, { start: "8:00", end: "9:00" })).toBe(false);
  });

  // A time off the half-hour grid can only come from corrupt or legacy data (timeProblem rejects it on
  // the way in), but if one is ever stored we must not silently book over a range we cannot read.
  it("fails closed: treats a range with an unreadable time as conflicting, never as non-overlapping", () => {
    expect(overlaps({ start: "13:15", end: "14:15" }, { start: "13:30", end: "14:00" })).toBe(true);
    expect(overlaps({ start: "9:15", end: "10:15" }, { start: "9:30", end: "10:00" })).toBe(true);
    expect(overlaps({ start: "", end: "" }, { start: "8:00", end: "20:00" })).toBe(true);
  });
});
