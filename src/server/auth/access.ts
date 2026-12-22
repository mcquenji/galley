import { and, eq } from "drizzle-orm";
import type { Db } from "../db/index.js";
import {
  account,
  oauthAccessToken,
  oauthConsent,
  oauthRefreshToken,
  session,
  userAccess,
} from "../db/schema/index.js";
import type { Logger } from "../logger.js";
import { decodeJwtClaims, rolesFromClaims } from "./roles.js";

export interface AccessPolicy {
  projectId: string;
  /** Any one of these lets a user in. */
  roles: string[];
  /** How long a role check is trusted before asking Zitadel again. */
  recheckAfterMs: number;
  /** If Zitadel is unreachable, how long the last good answer stays valid. */
  outageGraceMs: number;
}

export const DEFAULT_RECHECK_MS = 10 * 60_000;
export const DEFAULT_OUTAGE_GRACE_MS = 24 * 60 * 60_000;

export type DenyCode = "missing_role" | "access_revoked" | "idp_unavailable";
export type AccessDecision = { ok: true } | { ok: false; code: DenyCode };

/** Thrown when Zitadel definitively refuses a refresh (revoked grant, deactivated user). */
export class IdpRefusedError extends Error {
  override name = "IdpRefusedError";
}

export const ZITADEL_PROVIDER_ID = "zitadel";

export const DENY_MESSAGES: Record<DenyCode, string> = {
  missing_role: "Your account isn't in the group that can use Galley. Ask the admin for access.",
  access_revoked: "Your sign-in is no longer valid. Sign in again.",
  idp_unavailable: "The sign-in service can't be reached. Try again shortly.",
};

/**
 * Who may use Galley. Checked when a session is created and rechecked against
 * Zitadel while it is used, so removing the role or deactivating the user in
 * Zitadel locks them out within `recheckAfterMs`.
 */
export class AccessService {
  /** Set once Better Auth exists; returns a fresh ID token from Zitadel. */
  refreshIdToken: (userId: string) => Promise<string | null> = async () => null;
  /** Called when someone loses access, to close their open editors. */
  onRevoked: (userId: string) => void = () => {};

  private readonly checks = new Map<string, Promise<AccessDecision>>();

  constructor(
    private readonly db: Db,
    readonly policy: AccessPolicy,
    private readonly log: Logger,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private decide(roles: string[]): AccessDecision {
    return this.policy.roles.some((r) => roles.includes(r))
      ? { ok: true }
      : { ok: false, code: "missing_role" };
  }

  /** Called before Better Auth creates a session. */
  async onSignIn(userId: string): Promise<AccessDecision> {
    const [acct] = await this.db
      .select({ idToken: account.idToken })
      .from(account)
      .where(and(eq(account.userId, userId), eq(account.providerId, ZITADEL_PROVIDER_ID)));
    const claims = decodeJwtClaims(acct?.idToken);
    const roles = claims ? rolesFromClaims(claims, this.policy.projectId) : [];
    await this.store(userId, roles);
    const decision = this.decide(roles);
    return decision.ok ? decision : this.revoke(userId, decision.code);
  }

  /** Called on every authenticated request. Cheap unless the last check is stale. */
  check(userId: string): Promise<AccessDecision> {
    const pending = this.checks.get(userId);
    if (pending) return pending;
    const run = this.checkOnce(userId).finally(() => this.checks.delete(userId));
    this.checks.set(userId, run);
    return run;
  }

  private async checkOnce(userId: string): Promise<AccessDecision> {
    const [row] = await this.db.select().from(userAccess).where(eq(userAccess.userId, userId));
    if (!row) return this.revoke(userId, "access_revoked");
    const age = this.now().getTime() - row.checkedAt.getTime();
    if (age < this.policy.recheckAfterMs) {
      const d = this.decide(row.roles);
      return d.ok ? d : this.revoke(userId, d.code);
    }
    let idToken: string | null;
    try {
      idToken = await this.refreshIdToken(userId);
    } catch (err) {
      if (err instanceof IdpRefusedError) return this.revoke(userId, "access_revoked");
      this.log.warn({ err, userId }, "zitadel role recheck failed");
      if (age < this.policy.outageGraceMs) return this.decide(row.roles);
      return { ok: false, code: "idp_unavailable" };
    }
    const claims = decodeJwtClaims(idToken);
    if (!claims) return this.revoke(userId, "access_revoked");
    const roles = rolesFromClaims(claims, this.policy.projectId);
    await this.store(userId, roles);
    const d = this.decide(roles);
    return d.ok ? d : this.revoke(userId, d.code);
  }

  private async store(userId: string, roles: string[]) {
    const checkedAt = this.now();
    await this.db
      .insert(userAccess)
      .values({ userId, roles, checkedAt })
      .onConflictDoUpdate({ target: userAccess.userId, set: { roles, checkedAt } });
  }

  /** Ends every session and agent connection. Documents stay. */
  private async revoke(userId: string, code: DenyCode): Promise<AccessDecision> {
    await this.db.transaction(async (tx) => {
      await tx.delete(oauthConsent).where(eq(oauthConsent.userId, userId));
      await tx.delete(oauthAccessToken).where(eq(oauthAccessToken.userId, userId));
      await tx.delete(oauthRefreshToken).where(eq(oauthRefreshToken.userId, userId));
      await tx.delete(session).where(eq(session.userId, userId));
      await tx
        .update(account)
        .set({ accessToken: null, refreshToken: null, idToken: null })
        .where(and(eq(account.userId, userId), eq(account.providerId, ZITADEL_PROVIDER_ID)));
    });
    this.onRevoked(userId);
    return { ok: false, code };
  }
}
