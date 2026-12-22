import { createHash } from "node:crypto";
import { and, arrayContains, eq, gt, isNull, lt } from "drizzle-orm";
import type { Db } from "../db/index.js";
import {
  oauthAccessToken,
  oauthClient,
  oauthClientResource,
  oauthConsent,
  oauthUsage,
} from "../db/schema/index.js";

export interface AgentGrant {
  userId: string;
  clientId: string;
  scopes: Set<string>;
}

/** How Better Auth's oauth-provider stores opaque tokens (`storeTokens: "hashed"`). */
export const hashToken = (token: string) => createHash("sha256").update(token).digest("base64url");

/**
 * Checks an opaque access token on every MCP call: it must exist, be live,
 * be bound to `resource`, belong to an enabled client, and the user's consent
 * for that client must still exist. Deleting the consent (revoking the app)
 * therefore cuts the agent off at once, whatever its tokens say.
 */
export async function verifyAgentToken(
  db: Db,
  token: string,
  resource: string,
  now = new Date(),
): Promise<AgentGrant | null> {
  if (!token || token.length > 512) return null;
  const [row] = await db
    .select({
      userId: oauthAccessToken.userId,
      clientId: oauthAccessToken.clientId,
      scopes: oauthAccessToken.scopes,
      resources: oauthAccessToken.resources,
      disabled: oauthClient.disabled,
    })
    .from(oauthAccessToken)
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthAccessToken.clientId))
    .innerJoin(
      oauthClientResource,
      and(
        eq(oauthClientResource.clientId, oauthClient.clientId),
        eq(oauthClientResource.resourceId, resource),
      ),
    )
    .where(
      and(
        eq(oauthAccessToken.token, hashToken(token)),
        isNull(oauthAccessToken.revoked),
        gt(oauthAccessToken.expiresAt, now),
      ),
    );
  if (!row?.userId || row.disabled) return null;
  if (row.resources?.length !== 1 || row.resources[0] !== resource) return null;

  const [consent] = await db
    .select({ scopes: oauthConsent.scopes })
    .from(oauthConsent)
    .where(
      and(
        eq(oauthConsent.userId, row.userId),
        eq(oauthConsent.clientId, row.clientId),
        arrayContains(oauthConsent.resources, [resource]),
      ),
    );
  if (!consent) return null;
  // Never more than the user agreed to, even if a token says otherwise.
  const granted = new Set(consent.scopes);
  return {
    userId: row.userId,
    clientId: row.clientId,
    scopes: new Set(row.scopes.filter((s) => granted.has(s))),
  };
}

/** Records use for the connections page, at most once every few minutes per app. */
export async function touchUsage(db: Db, userId: string, clientId: string, now = new Date()) {
  const stale = new Date(now.getTime() - 5 * 60_000);
  await db
    .insert(oauthUsage)
    .values({ userId, clientId, lastUsedAt: now })
    .onConflictDoUpdate({
      target: [oauthUsage.userId, oauthUsage.clientId],
      set: { lastUsedAt: now },
      setWhere: lt(oauthUsage.lastUsedAt, stale),
    });
}
