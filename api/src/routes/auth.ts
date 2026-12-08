import type { FastifyInstance } from "fastify";
import { SESSION_DAYS, checkLogin, createSession, deleteSession, requireUser } from "../auth.js";
import type { Db } from "../db.js";

export function registerAuthRoutes(app: FastifyInstance, db: Db): void {
  app.post<{ Body: { email?: unknown; password?: unknown } }>("/api/auth/login", async (req, reply) => {
    const { email, password } = req.body ?? {};
    if (typeof email !== "string" || typeof password !== "string") {
      return reply.code(400).send({ error: "Email and password are required." });
    }
    const user = checkLogin(db, email, password);
    if (!user) return reply.code(401).send({ error: "Wrong email or password." });
    reply.setCookie("sid", createSession(db, user.id), {
      signed: true,
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_DAYS * 86_400,
    });
    return user;
  });

  app.post("/api/auth/logout", async (req, reply) => {
    const raw = req.cookies.sid;
    const { valid, value } = raw ? req.unsignCookie(raw) : { valid: false, value: null };
    if (valid && value) deleteSession(db, value);
    reply.clearCookie("sid", { path: "/" });
    return reply.code(204).send();
  });

  app.get("/api/auth/me", async (req, reply) => requireUser(req, reply) ?? reply);
}
