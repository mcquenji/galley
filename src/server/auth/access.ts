import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "../db/index.js";
import {
  account,
  oauthAccessToken,
  oauthConsent,
  oauthRefreshToken,
  session,
  user,
  userAccess,
} from "../db/schema/index.js";
import type { Logger } from "../logger.js";
import { decodeJwtClaims, rolesFromClaims } from "./roles.js";

export interface AccessPolicy {
  /** The Zitadel project with the roles, or null without Zitadel. */
  projectId: string | null;
  /** Any one of these lets a user in through Zitadel. */
  roles: string[];
  /** The other providers in use. They have no roles, so the address decides. */
  providers: string[];
  /** Addresses and `@domains` that may use those. Empty: everyone. */
  emails: string[];
  /** How long a role check is trusted before asking Zitadel again. */
  recheckAfterMs: number;
  /** If Zitadel is unreachable, how long the last good answer stays valid. */
  outageGraceMs: number;
}

export const DEFAULT_RECHECK_MS = 10 * 60_000;
export const DEFAULT_OUTAGE_GRACE_MS = 24 * 60 * 60_000;

export type DenyCode =
  | "missing_role"
  | "access_revoked"
  | "idp_unavailable"
  | "email_not_allowed"
  | "email_not_verified";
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
  email_not_allowed:
    "Your email address isn't on the list for this Galley. Ask the admin for access.",
  email_not_verified: "Confirm your email address with this provider first, then sign in again.",
};

/**
 * Who may use Galley. Someone with accounts at several providers needs only one
 * that lets them in.
 *
 * Zitadel goes by roles. They are checked when a session is created and
 * rechecked while it is used, so removing the role or deactivating the user in
 * Zitadel locks them out within `recheckAfterMs`. The other providers go by the
 * verified address, which is compared with the allowlist on every request.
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

  /** Whether everyone on the internet can get an account. */
  get isOpen() {
    return this.policy.providers.length > 0 && !this.policy.emails.length;
  }

  /** Whether an address may be used with a provider that has no roles. */
  decideEmail(email: string | null | undefined, verified: boolean): AccessDecision {
    // Others find and invite people by their address, so it has to be theirs.
    if (!email || !verified) return { ok: false, code: "email_not_verified" };
    const address = email.toLowerCase();
    const domain = address.slice(address.lastIndexOf("@"));
    const { emails } = this.policy;
    return !emails.length || emails.includes(address) || emails.includes(domain)
      ? { ok: true }
      : { ok: false, code: "email_not_allowed" };
  }

  private async allowedByEmail(userId: string): Promise<boolean> {
    if (!this.policy.providers.length) return false;
    const [row] = await this.db
      .select({ email: user.email, verified: user.emailVerified })
      .from(user)
      .innerJoin(account, eq(account.userId, user.id))
      .where(and(eq(user.id, userId), inArray(account.providerId, this.policy.providers)))
      .limit(1);
    return row !== undefined && this.decideEmail(row.email, row.verified).ok;
  }

  /** Called before Better Auth creates a session. */
  async onSignIn(userId: string): Promise<AccessDecision> {
    if (await this.allowedByEmail(userId)) return { ok: true };
    const [acct] = await this.db
      .select({ idToken: account.idToken })
      .from(account)
      .where(and(eq(account.userId, userId), eq(account.providerId, ZITADEL_PROVIDER_ID)));
    const claims = decodeJwtClaims(acct?.idToken);
    const { projectId } = this.policy;
    const roles = claims && projectId ? rolesFromClaims(claims, projectId) : [];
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
    if (await this.allowedByEmail(userId)) return { ok: true };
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
    if (!claims || !this.policy.projectId) return this.revoke(userId, "access_revoked");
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
