import { and, eq } from "drizzle-orm";
import type { Db } from "../db/index.js";
import { account } from "../db/schema/index.js";
import { IdpRefusedError, ZITADEL_PROVIDER_ID } from "./access.js";

/** Scopes asked of Zitadel: identity, a refresh token, and the project's roles. */
export const zitadelScopes = (projectId: string) => [
  "openid",
  "profile",
  "email",
  "offline_access",
  `urn:zitadel:iam:org:project:id:${projectId}:aud`,
  "urn:zitadel:iam:org:projects:roles",
];

/**
 * Refreshes a user's Zitadel tokens and returns the new ID token, which
 * carries their current roles. Better Auth's own refresh endpoint folds every
 * failure into one error; the gate needs to tell "Zitadel said no" (lock out)
 * from "Zitadel is down" (keep the last answer for a while).
 */
export function createZitadelRefresher(opts: {
  db: Db;
  issuer: string;
  clientId: string;
  fetch?: typeof fetch;
}) {
  const doFetch = opts.fetch ?? fetch;
  let tokenEndpoint: string | undefined;

  return async function refreshIdToken(userId: string): Promise<string | null> {
    const [acct] = await opts.db
      .select({ id: account.id, refreshToken: account.refreshToken })
      .from(account)
      .where(and(eq(account.userId, userId), eq(account.providerId, ZITADEL_PROVIDER_ID)));
    if (!acct?.refreshToken) throw new IdpRefusedError("no refresh token stored");

    if (!tokenEndpoint) {
      const res = await doFetch(new URL("/.well-known/openid-configuration", opts.issuer), {
        signal: AbortSignal.timeout(5_000),
      });
      if (!res.ok) throw new Error(`discovery failed: ${res.status}`);
      const meta = (await res.json()) as { token_endpoint?: string };
      if (!meta.token_endpoint) throw new Error("discovery has no token_endpoint");
      tokenEndpoint = meta.token_endpoint;
    }

    const res = await doFetch(tokenEndpoint, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: acct.refreshToken,
        client_id: opts.clientId,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await res.json().catch(() => ({}))) as {
      error?: string;
      id_token?: string;
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    };
    if (res.status === 400 || res.status === 401) {
      throw new IdpRefusedError(`zitadel refused refresh: ${body.error ?? res.status}`);
    }
    if (!res.ok) throw new Error(`zitadel token endpoint returned ${res.status}`);

    await opts.db
      .update(account)
      .set({
        accessToken: body.access_token ?? null,
        // Zitadel rotates refresh tokens; keep the old one only if it didn't send a new one.
        refreshToken: body.refresh_token ?? acct.refreshToken,
        idToken: body.id_token ?? null,
        accessTokenExpiresAt: body.expires_in
          ? new Date(Date.now() + body.expires_in * 1000)
          : null,
      })
      .where(eq(account.id, acct.id));
    return body.id_token ?? null;
  };
}
