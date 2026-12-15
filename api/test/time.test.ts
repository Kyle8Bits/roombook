import { describe, expect, it } from "vitest";
import { byStart, overlaps } from "../src/time.js";

describe("time", () => {
  it("refuses to compare a time that isn't on the hour or half hour", () => {
    expect(() => overlaps({ start: "9:15", end: "10:00" }, { start: "9:00", end: "11:00" })).toThrow("9:15");
    expect(() => byStart({ start: "9:00", end: "10:00" }, { start: "nine", end: "10:00" })).toThrow("nine");
  });
});
