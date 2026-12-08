// Creates (or resets) the local test users and prints their logins as JSON: {"admin": {"email", "password"}, …}.
// Passwords are random on every run. DB_PATH picks the database, as for the API.
import { randomBytes } from "node:crypto";
import { hashPassword } from "../src/auth.js";
import { openDb } from "../src/db.js";

const PEOPLE = [
  { key: "admin", email: "admin@test.local", name: "Ada Admin", role: "admin" },
  { key: "member", email: "member@test.local", name: "Mai Member", role: "member" },
  { key: "member2", email: "member2@test.local", name: "Minh Member", role: "member" },
] as const;

const db = openDb();
const upsert = db.prepare(
  `INSERT INTO users (email, name, role, password_hash) VALUES (?, ?, ?, ?)
   ON CONFLICT (email) DO UPDATE SET name = excluded.name, role = excluded.role, password_hash = excluded.password_hash`,
);
const logins: Record<string, { email: string; password: string }> = {};
for (const p of PEOPLE) {
  const password = randomBytes(9).toString("base64url");
  upsert.run(p.email, p.name, p.role, hashPassword(password));
  logins[p.key] = { email: p.email, password };
}
db.close();
console.log(JSON.stringify(logins, null, 2));
