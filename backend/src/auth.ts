import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";
import { db, type LocalDb } from "./local/db.js";
import { OWNER, sessionFor, type Session } from "./local/session.js";

export type AuthVars = { user: typeof OWNER; db: LocalDb; session: Session };

export const bearer = (header: string | undefined) => (header?.startsWith("Bearer ") ? header.slice(7) : "");

// Only you get past this point: a valid login token from one of your logins.
export const requireOwner = createMiddleware<{ Variables: AuthVars }>(async (c, next) => {
  const session = sessionFor(bearer(c.req.header("Authorization")));
  if (!session) throw new HTTPException(401, { message: "Not logged in" });
  c.set("user", OWNER);
  c.set("db", db);
  c.set("session", session);
  await next();
});
