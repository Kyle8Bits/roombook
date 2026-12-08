import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Db } from "./db.js";

export type Role = "admin" | "member";
export type User = { id: number; email: string; name: string; role: Role };

export const SESSION_DAYS = 7;

export function hashPassword(password: string): string {
  return bcrypt.hashSync(password, 10);
}

export function checkLogin(db: Db, email: string, password: string): User | null {
  const row = db.prepare("SELECT id, email, name, role, password_hash FROM users WHERE email = ?").get(email.trim().toLowerCase()) as
    | (User & { password_hash: string })
    | undefined;
  if (!row || !bcrypt.compareSync(password, row.password_hash)) return null;
  return { id: row.id, email: row.email, name: row.name, role: row.role };
}

export function createSession(db: Db, userId: number): string {
  const id = randomBytes(24).toString("base64url");
  const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000).toISOString();
  db.prepare("INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)").run(id, userId, expires);
  return id;
}

export function sessionUser(db: Db, sid: string): User | null {
  const row = db
    .prepare("SELECT u.id, u.email, u.name, u.role FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ? AND s.expires_at > ?")
    .get(sid, new Date().toISOString()) as User | undefined;
  return row ?? null;
}

export function deleteSession(db: Db, sid: string): void {
  db.prepare("DELETE FROM sessions WHERE id = ?").run(sid);
}

/** The signed-in user, or null after replying 401. */
export function requireUser(req: FastifyRequest, reply: FastifyReply): User | null {
  if (!req.user) {
    reply.code(401).send({ error: "Please sign in." });
    return null;
  }
  return req.user;
}

/** The signed-in admin, or null after replying 401 or 403. */
export function requireAdmin(req: FastifyRequest, reply: FastifyReply): User | null {
  const user = requireUser(req, reply);
  if (user && user.role !== "admin") {
    reply.code(403).send({ error: "Only admins can do that." });
    return null;
  }
  return user;
}
