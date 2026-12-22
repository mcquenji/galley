import { createHmac, randomBytes } from "node:crypto";
import type { Db } from "../db/index.js";
import { session } from "../db/schema/index.js";

/** Creates a session row and the signed cookie Better Auth expects for it. */
export async function createSessionCookie(db: Db, secret: string, userId: string) {
  const token = randomBytes(24).toString("base64url");
  await db.insert(session).values({
    token,
    userId,
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    updatedAt: new Date(),
  });
  const signature = createHmac("sha256", secret).update(token).digest("base64");
  return `better-auth.session_token=${encodeURIComponent(`${token}.${signature}`)}`;
}
