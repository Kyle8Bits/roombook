import cookie from "@fastify/cookie";
import Fastify, { type FastifyInstance } from "fastify";
import { type User, sessionUser } from "./auth.js";
import type { Db } from "./db.js";
import { registerAuthRoutes } from "./routes/auth.js";
import { registerBookingRoutes } from "./routes/bookings.js";
import { registerRoomRoutes } from "./routes/rooms.js";

declare module "fastify" {
  interface FastifyRequest {
    user: User | null;
  }
}

export function buildApp(db: Db, opts: { secret?: string } = {}): FastifyInstance {
  const app = Fastify({ logger: false });
  app.register(cookie, { secret: opts.secret ?? process.env.SESSION_SECRET ?? "dev-only-secret" });
  app.decorateRequest("user", null);
  app.addHook("preHandler", async (req) => {
    const raw = req.cookies.sid;
    if (!raw) return;
    const { valid, value } = req.unsignCookie(raw);
    req.user = valid && value ? sessionUser(db, value) : null;
  });
  app.get("/api/health", async () => ({ ok: true }));
  registerAuthRoutes(app, db);
  registerRoomRoutes(app, db);
  registerBookingRoutes(app, db);
  return app;
}
