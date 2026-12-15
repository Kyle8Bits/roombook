import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { hashPassword } from "../src/auth.js";
import { openDb } from "../src/db.js";

export const PASSWORD = "test-password";

/** A fresh in-memory app with admin, member and member2 signed in; `call` sends a request as one of them. */
export async function testApp() {
  const db = openDb(":memory:");
  const add = db.prepare("INSERT INTO users (email, name, role, password_hash) VALUES (?, ?, ?, ?)");
  const hash = hashPassword(PASSWORD);
  add.run("admin@test.local", "Ada Admin", "admin", hash);
  add.run("member@test.local", "Mai Member", "member", hash);
  add.run("member2@test.local", "Minh Member", "member", hash);
  const app: FastifyInstance = buildApp(db, { secret: "test-secret" });
  await app.ready();
  const cookies: Record<string, string> = {};
  for (const who of ["admin", "member", "member2"]) {
    const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: `${who}@test.local`, password: PASSWORD } });
    cookies[who] = String(res.headers["set-cookie"]).split(";")[0];
  }
  const call = (who: string | null, method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object) =>
    app.inject({ method, url, payload, headers: who ? { cookie: cookies[who] } : {} });
  const book = (who: string, roomId: number, start: string, end: string, date = "2026-03-02") =>
    call(who, "POST", "/api/bookings", { roomId, date, start, end });
  return { app, call, book };
}
