import { and, desc, eq, isNull, lt, notExists, sql } from "drizzle-orm";
import type { Db } from "../db/index.js";
import {
  oauthAccessToken,
  oauthClient,
  oauthConsent,
  oauthRefreshToken,
  oauthUsage,
} from "../db/schema/index.js";

export interface Connection {
  clientId: string;
  name: string;
  uri: string | null;
  icon: string | null;
  scopes: string[];
  connectedAt: Date;
  lastUsedAt: Date | null;
}

/** A client's display name: its own, else its site, else its id. */
export function clientLabel(c: { name?: string | null; uri?: string | null; clientId: string }) {
  if (c.name) return c.name;
  for (const v of [c.uri, c.clientId]) {
    try {
      if (v) return new URL(v).host;
    } catch {}
  }
  return c.clientId;
}

/** Apps the user has let in, newest first. */
export async function listConnections(db: Db, userId: string): Promise<Connection[]> {
  const rows = await db
    .select({
      clientId: oauthConsent.clientId,
      scopes: oauthConsent.scopes,
      connectedAt: oauthConsent.createdAt,
      name: oauthClient.name,
      uri: oauthClient.uri,
      icon: oauthClient.icon,
      lastUsedAt: oauthUsage.lastUsedAt,
    })
    .from(oauthConsent)
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
    .leftJoin(
      oauthUsage,
      and(
        eq(oauthUsage.userId, oauthConsent.userId),
        eq(oauthUsage.clientId, oauthConsent.clientId),
      ),
    )
    .where(eq(oauthConsent.userId, userId))
    .orderBy(desc(oauthConsent.createdAt));
  return rows.map((r) => ({
    clientId: r.clientId,
    name: clientLabel(r),
    uri: r.uri,
    icon: r.icon,
    scopes: r.scopes,
    connectedAt: r.connectedAt,
    lastUsedAt: r.lastUsedAt ?? null,
  }));
}

/**
 * Disconnects an app: removes the consent and revokes its tokens. /mcp checks
 * the consent on every call, so the app's next request fails with 401.
 */
export async function revokeConnection(
  db: Db,
  userId: string,
  clientId: string,
) {
  return db.transaction(async (tx) => {
    const gone = await tx
      .delete(oauthConsent)
      .where(and(eq(oauthConsent.userId, userId), eq(oauthConsent.clientId, clientId)))
      .returning({ id: oauthConsent.id });
    const now = new Date();
    await tx
      .update(oauthRefreshToken)
      .set({ revoked: now })
      .where(
        and(
          eq(oauthRefreshToken.userId, userId),
          eq(oauthRefreshToken.clientId, clientId),
          isNull(oauthRefreshToken.revoked),
        ),
      );
    await tx
      .update(oauthAccessToken)
      .set({ revoked: now })
      .where(
        and(
          eq(oauthAccessToken.userId, userId),
          eq(oauthAccessToken.clientId, clientId),
          isNull(oauthAccessToken.revoked),
        ),
      );
    await tx
      .delete(oauthUsage)
      .where(and(eq(oauthUsage.userId, userId), eq(oauthUsage.clientId, clientId)));
    return gone.length > 0;
  });
}

/** Self-registered (DCR) clients nobody connected within 30 days are deleted. */
export async function deleteUnusedClients(db: Db, now = new Date()) {
  const cutoff = new Date(now.getTime() - 30 * 24 * 60 * 60_000);
  const gone = await db
    .delete(oauthClient)
    .where(
      and(
        isNull(oauthClient.userId),
        isNull(oauthClient.clientDiscoveryId),
        sql`${oauthClient.clientId} not like 'https://%'`,
        lt(oauthClient.createdAt, cutoff),
        notExists(
          db
            .select({ one: sql`1` })
            .from(oauthConsent)
            .where(eq(oauthConsent.clientId, oauthClient.clientId)),
        ),
      ),
    )
    .returning({ clientId: oauthClient.clientId });
  return gone.length;
}
