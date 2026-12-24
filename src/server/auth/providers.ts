import type { BetterAuthOptions } from "better-auth";
import type { GenericOAuthConfig } from "better-auth/plugins";
import type { SignInProvider } from "../../shared/protocol.js";
import type { Env } from "../env.js";
import { ZITADEL_PROVIDER_ID } from "./access.js";
import { zitadelScopes } from "./zitadel.js";

export interface Providers {
  /** What the sign-in page offers, in this order. */
  list: SignInProvider[];
  generic: GenericOAuthConfig[];
  social: NonNullable<BetterAuthOptions["socialProviders"]>;
}

/** Everyone with a personal Microsoft account is in this tenant. Microsoft checks their addresses. */
const MICROSOFT_PERSONAL = "9188040d-6c67-4c5b-b112-36a304b66dad";
const MICROSOFT_SHARED = ["common", "organizations", "consumers"];

/**
 * Whether Microsoft vouches for the address. It usually sends no such claim,
 * and the admin of any tenant can enter any address for their users. So only
 * the host's own tenant, personal accounts and proven domains count.
 */
export function microsoftVerified(
  profile: { tid?: string; xms_edov?: unknown; email_verified?: unknown },
  tenant: string,
): boolean {
  const yes = (v: unknown) => v === true || v === 1 || v === "1" || v === "true";
  return (
    !MICROSOFT_SHARED.includes(tenant) ||
    profile.tid === MICROSOFT_PERSONAL ||
    yes(profile.xms_edov) ||
    yes(profile.email_verified)
  );
}

/** The ways to sign in that the configuration turns on. */
export function providersFrom(env: Env): Providers {
  const list: SignInProvider[] = [];
  const generic: GenericOAuthConfig[] = [];
  const social: Providers["social"] = {};
  const postLogoutRedirectURI = `${env.BETTER_AUTH_URL.replace(/\/$/, "")}/`;
  const common = {
    requireIdTokenVerification: true,
    pkce: true,
    overrideUserInfo: true,
    postLogoutRedirectURI,
  };

  if (env.ZITADEL_ISSUER && env.ZITADEL_CLIENT_ID && env.ZITADEL_PROJECT_ID) {
    list.push({ id: ZITADEL_PROVIDER_ID, name: "Zitadel" });
    generic.push({
      ...common,
      providerId: ZITADEL_PROVIDER_ID,
      name: "Zitadel",
      discoveryUrl: discovery(env.ZITADEL_ISSUER),
      clientId: env.ZITADEL_CLIENT_ID,
      // Zitadel "PKCE" apps are public clients: no secret, PKCE proves possession.
      tokenEndpointAuth: { method: "none" },
      scopes: zitadelScopes(env.ZITADEL_PROJECT_ID),
    });
  }
  if (env.OIDC_ISSUER && env.OIDC_CLIENT_ID) {
    list.push({ id: "oidc", name: env.OIDC_NAME });
    generic.push({
      ...common,
      providerId: "oidc",
      name: env.OIDC_NAME,
      discoveryUrl: discovery(env.OIDC_ISSUER),
      clientId: env.OIDC_CLIENT_ID,
      ...(env.OIDC_CLIENT_SECRET
        ? {
            clientSecret: env.OIDC_CLIENT_SECRET,
            tokenEndpointAuth: { method: env.OIDC_CLIENT_AUTH },
          }
        : { tokenEndpointAuth: { method: "none" as const } }),
      scopes: ["openid", "profile", "email"],
    });
  }

  // The name and address follow the provider, so the allowlist sees the current address.
  const overrideUserInfoOnSignIn = true;
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
    list.push({ id: "google", name: "Google" });
    social.google = {
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      prompt: "select_account",
      overrideUserInfoOnSignIn,
    };
  }
  if (env.MICROSOFT_CLIENT_ID && env.MICROSOFT_CLIENT_SECRET) {
    const tenantId = env.MICROSOFT_TENANT_ID;
    list.push({ id: "microsoft", name: "Microsoft" });
    social.microsoft = {
      clientId: env.MICROSOFT_CLIENT_ID,
      clientSecret: env.MICROSOFT_CLIENT_SECRET,
      tenantId,
      prompt: "select_account",
      // The picture would be stored in the database as text.
      disableProfilePhoto: true,
      mapProfileToUser: (p) => ({ emailVerified: microsoftVerified(p, tenantId) }),
      overrideUserInfoOnSignIn,
    };
  }
  if (env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET) {
    list.push({ id: "github", name: "GitHub" });
    social.github = {
      clientId: env.GITHUB_CLIENT_ID,
      clientSecret: env.GITHUB_CLIENT_SECRET,
      overrideUserInfoOnSignIn,
    };
  }
  if (env.GITLAB_CLIENT_ID && env.GITLAB_CLIENT_SECRET) {
    list.push({ id: "gitlab", name: "GitLab" });
    social.gitlab = {
      clientId: env.GITLAB_CLIENT_ID,
      clientSecret: env.GITLAB_CLIENT_SECRET,
      issuer: env.GITLAB_ISSUER,
      // GitLab has no claim for it, but only uses an address once it is confirmed.
      mapProfileToUser: (p) => ({ emailVerified: Boolean(p.confirmed_at) }),
      overrideUserInfoOnSignIn,
    };
  }
  if (env.DISCORD_CLIENT_ID && env.DISCORD_CLIENT_SECRET) {
    list.push({ id: "discord", name: "Discord" });
    social.discord = {
      clientId: env.DISCORD_CLIENT_ID,
      clientSecret: env.DISCORD_CLIENT_SECRET,
      overrideUserInfoOnSignIn,
    };
  }
  return { list, generic, social };
}

/** Next to the issuer, which can have a path, as with Keycloak's realms. */
const discovery = (issuer: string) =>
  `${issuer.replace(/\/$/, "")}/.well-known/openid-configuration`;
