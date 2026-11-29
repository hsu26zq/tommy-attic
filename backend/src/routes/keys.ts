import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { requireOwner, type AuthVars } from "../auth.js";
import { confirmRecoverySaved, pendingRecoveryKey, replaceRecoveryKey } from "../store/keys.js";
import { keystoreName } from "../store/keystore.js";

// The recovery key: shown until the owner proves it is saved, then never again (design §9.2)
const keys = new Hono<{ Variables: AuthVars }>();
keys.use("*", requireOwner);

keys.get("/recovery", (c) => c.json({ pending: !!pendingRecoveryKey(), key: pendingRecoveryKey(), keystore: keystoreName() }));

keys.post("/recovery/confirm", async (c) => {
  const { last } = await c.req.json().catch(() => ({ last: "" }));
  if (!confirmRecoverySaved(String(last ?? ""))) throw new HTTPException(400, { message: "Those characters don't match the end of your key" });
  return c.json({ ok: true });
});

// Replacing needs a fresh login (Face ID within the last 5 minutes)
keys.post("/recovery/replace", (c) => {
  if (Date.now() - Date.parse(c.var.session.last_auth_at) > 5 * 60 * 1000) throw new HTTPException(403, { message: "Confirm with Face ID first" });
  return c.json({ key: replaceRecoveryKey() });
});

export default keys;
