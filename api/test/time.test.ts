import { describe, expect, it } from "vitest";
import { overlaps } from "../src/time.js";

describe("overlaps", () => {
  it("catches a morning booking that runs past 10:00", () => {
    expect(overlaps({ start: "9:00", end: "10:30" }, { start: "9:30", end: "11:00" })).toBe(true);
    expect(overlaps({ start: "9:30", end: "11:00" }, { start: "9:00", end: "10:30" })).toBe(true);
    expect(overlaps({ start: "8:00", end: "12:00" }, { start: "10:00", end: "11:00" })).toBe(true);
  });

  it("treats 9:00 and 09:00 as the same time", () => {
    expect(overlaps({ start: "09:00", end: "10:00" }, { start: "9:30", end: "10:30" })).toBe(true);
  });

  it("lets touching ranges through", () => {
    expect(overlaps({ start: "9:00", end: "10:00" }, { start: "10:00", end: "11:00" })).toBe(false);
    expect(overlaps({ start: "9:30", end: "10:00" }, { start: "8:00", end: "9:30" })).toBe(false);
  });
});

describe("overlaps with a time it can't read", () => {
  it("counts it as a clash rather than letting the booking through", () => {
    expect(overlaps({ start: "10:15", end: "11:15" }, { start: "10:30", end: "11:00" })).toBe(true);
    expect(overlaps({ start: "9:00 ", end: "12:00" }, { start: "10:00", end: "11:00" })).toBe(true);
  });
});
