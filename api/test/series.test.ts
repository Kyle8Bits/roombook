import type { FastifyInstance } from "fastify";
import { beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { hashPassword } from "../src/auth.js";
import { openDb } from "../src/db.js";

let app: FastifyInstance;
const cookies: Record<string, string> = {};
const PASSWORD = "test-password";
const MON = "2026-03-02"; // a Monday; weekly dates land on 03-02, 03-09, 03-16, 03-23, ...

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

const book = (who: string, body: object) => call(who, "POST", "/api/bookings", { roomId: 1, start: "10:00", end: "11:00", ...body });
const mine = async (who: string) => (await call(who, "GET", "/api/bookings/mine")).json() as { id: number; date: string; seriesId: number | null; cancelledBy: string | null }[];
const active = async () => (await call("admin", "GET", "/api/bookings")).json() as { id: number }[];

describe("weekly series", () => {
  // Criterion 1
  it("creates a weekly series of N bookings sharing one series id", async () => {
    const res = await book("member", { date: MON, repeatWeeks: 4 });
    expect(res.statusCode).toBe(201);
    const { seriesId, bookings } = res.json();
    expect(typeof seriesId).toBe("number");
    expect(bookings).toHaveLength(4);
    expect(bookings.map((b: { date: string }) => b.date)).toEqual(["2026-03-02", "2026-03-09", "2026-03-16", "2026-03-23"]);
    expect(new Set(bookings.map((b: { seriesId: number }) => b.seriesId))).toEqual(new Set([seriesId]));
    expect((await mine("member")).filter((b) => b.seriesId === seriesId)).toHaveLength(4);
  });

  // Criterion 2
  it("rejects repeatWeeks outside 2..8 and keeps single-booking behaviour", async () => {
    for (const bad of [0, 1, 9, 2.5]) {
      const res = await book("member", { date: MON, repeatWeeks: bad });
      expect(res.statusCode).toBe(400);
    }
    expect(await mine("member")).toHaveLength(0); // none of the rejected attempts booked anything
    const single = await book("member", { date: MON }); // repeatWeeks omitted -> one standalone booking
    expect(single.statusCode).toBe(201);
    expect(single.json()).toMatchObject({ date: MON });
    expect(single.json().seriesId).toBeNull();
  });

  // Criterion 3
  it("refuses the whole series and lists every clashing date when any week clashes", async () => {
    expect((await book("member2", { date: "2026-03-09" })).statusCode).toBe(201);
    expect((await book("member2", { date: "2026-03-23" })).statusCode).toBe(201);
    const res = await book("member", { date: MON, repeatWeeks: 4 });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toContain("2026-03-09");
    expect(res.json().error).toContain("2026-03-23");
    expect(res.json().clashes.map((c: { date: string }) => c.date)).toEqual(["2026-03-09", "2026-03-23"]);
    expect(await mine("member")).toHaveLength(0); // nothing was booked for the member
  });

  // Criterion 5
  it("member cancels one date of a series and the rest remain", async () => {
    const { bookings } = (await book("member", { date: MON, repeatWeeks: 4 })).json();
    expect((await call("member", "DELETE", `/api/bookings/${bookings[1].id}`)).statusCode).toBe(204);
    const left = await mine("member");
    expect(left.map((b) => b.date)).toEqual(["2026-03-02", "2026-03-16", "2026-03-23"]);
  });

  // Criterion 6
  it("member cancels the whole series and all its dates are gone", async () => {
    const { seriesId } = (await book("member", { date: MON, repeatWeeks: 3 })).json();
    expect((await call("member", "DELETE", `/api/bookings/series/${seriesId}`)).statusCode).toBe(204);
    expect(await mine("member")).toHaveLength(0);
  });

  // Criterion 7
  it("admin cancels another member's single booking and whole series", async () => {
    const single = (await book("member", { date: "2026-04-06" })).json();
    const { seriesId } = (await book("member", { date: MON, repeatWeeks: 3 })).json();
    expect((await call("admin", "DELETE", `/api/bookings/${single.id}`)).statusCode).toBe(204);
    expect((await call("admin", "DELETE", `/api/bookings/series/${seriesId}`)).statusCode).toBe(204);
    expect(await active()).toHaveLength(0); // all dropped from the live schedule
  });

  // Criterion 8
  it("admin-cancelled bookings appear in the member's list marked cancelled by an admin", async () => {
    const single = (await book("member", { date: "2026-04-06" })).json();
    const { seriesId } = (await book("member", { date: MON, repeatWeeks: 3 })).json();
    await call("admin", "DELETE", `/api/bookings/${single.id}`);
    await call("admin", "DELETE", `/api/bookings/series/${seriesId}`);
    const list = await mine("member");
    expect(list).toHaveLength(4); // 1 single + 3 series dates, all kept as tombstones
    expect(list.every((b) => b.cancelledBy === "admin")).toBe(true);
    expect(await active()).toHaveLength(0); // and gone from All bookings
  });

  // Criterion 13
  it("detects an overlap even across single- and double-digit hours", async () => {
    expect((await book("member", { date: MON, start: "9:00", end: "11:00" })).statusCode).toBe(201);
    const clash = await book("member2", { date: MON, start: "10:00", end: "10:30" }); // fully inside 9:00-11:00
    expect(clash.statusCode).toBe(409);
    const series = await book("member2", { date: MON, repeatWeeks: 3, start: "10:00", end: "10:30" });
    expect(series.statusCode).toBe(409); // week 1 clashes with the 9:00-11:00 booking
    expect(series.json().clashes.map((c: { date: string }) => c.date)).toContain(MON);
  });

  // Criterion 14
  it("rejects impossible calendar dates on both the single and series paths", async () => {
    for (const bad of ["2027-02-30", "2027-04-31", "2027-13-01"]) {
      expect((await book("member", { date: bad })).statusCode).toBe(400);
      expect((await book("member", { date: bad, repeatWeeks: 2 })).statusCode).toBe(400);
    }
    expect(await mine("member")).toHaveLength(0); // nothing booked under a rolled-over date
    // a real date still works, and a series starting on it begins exactly on that date
    const res = await book("member", { date: "2027-02-28", repeatWeeks: 2 });
    expect(res.statusCode).toBe(201);
    expect(res.json().bookings[0].date).toBe("2027-02-28");
  });

  // Criterion 12
  it("member can dismiss an admin-cancelled notice from their own list", async () => {
    const single = (await book("member", { date: "2026-04-06" })).json();
    await call("admin", "DELETE", `/api/bookings/${single.id}`); // admin cancels -> visible tombstone
    const seen = await mine("member");
    expect(seen).toHaveLength(1);
    expect(seen[0].cancelledBy).toBe("admin");
    expect((await call("member", "DELETE", `/api/bookings/${single.id}`)).statusCode).toBe(204); // owner dismisses it
    expect(await mine("member")).toHaveLength(0);
  });

  // Criterion 9
  it("a slot freed by cancellation can be booked again", async () => {
    const own = (await book("member", { date: MON })).json(); // member books 10:00-11:00
    expect((await call("member", "DELETE", `/api/bookings/${own.id}`)).statusCode).toBe(204); // self-cancel frees it
    expect((await book("member2", { date: MON })).statusCode).toBe(201); // another member re-books the same slot

    const again = (await book("admin", { date: "2026-05-04" })).json(); // admin's own booking (owner)
    // an admin cancelling a *member's* booking is a soft-cancel; prove that also frees the slot
    const memberBooking = (await book("member", { date: "2026-05-11" })).json();
    await call("admin", "DELETE", `/api/bookings/${memberBooking.id}`);
    expect((await book("member2", { date: "2026-05-11" })).statusCode).toBe(201);
    expect(again.id).toBeGreaterThan(0);
  });
});
