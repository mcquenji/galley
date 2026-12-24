/**
 * Development helper: creates (or reuses) a user with the right role and a
 * session, and prints a signed session cookie, so the app can be used without
 * a provider. Set the cookie for `localhost` in the browser.
 *
 *   pnpm dev:session "Alex Doe" alex@example.com
 *
 * The role check is marked fresh for a year, since there is no Zitadel refresh
 * token to recheck with. Refuses to run with NODE_ENV=production.
 */
import path from "node:path";
import { eq } from "drizzle-orm";
import { createDb, runMigrations, schema } from "../db/index.js";
import { createSessionCookie } from "./cookie.js";

if (process.env.NODE_ENV === "production") throw new Error("dev-session is for development only");
const databaseUrl = process.env.DATABASE_URL;
const secret = process.env.BETTER_AUTH_SECRET;
if (!databaseUrl || !secret) throw new Error("DATABASE_URL and BETTER_AUTH_SECRET are required");

const args = process.argv.slice(2);
const [name = "Alex Doe", email = "alex@example.com"] = args.filter((a) => !a.startsWith("--"));
const { db, pool } = createDb(databaseUrl);
await runMigrations(db, path.resolve("drizzle"));

let [user] = await db.select().from(schema.user).where(eq(schema.user.email, email));
user ??= (await db.insert(schema.user).values({ name, email, emailVerified: true }).returning())[0];
if (!user) throw new Error("Couldn't create user");

const roles = ["student"];
const checkedAt = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
await db
  .insert(schema.userAccess)
  .values({ userId: user.id, roles, checkedAt })
  .onConflictDoUpdate({ target: schema.userAccess.userId, set: { roles, checkedAt } });

const cookie = await createSessionCookie(db, secret, user.id);
console.log(JSON.stringify({ userId: user.id, cookie }));
await pool.end();
