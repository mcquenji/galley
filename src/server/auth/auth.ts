import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { mcp } from "@better-auth/mcp";
import type { ClientMetadataResourceFetch } from "@better-auth/oauth-provider";
import { APIError, betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { createAuthMiddleware } from "better-auth/api";
import { genericOAuth } from "better-auth/plugins";
import { type Db, schema } from "../db/index.js";
import { type AccessService, DENY_MESSAGES, ZITADEL_PROVIDER_ID } from "./access.js";
import type { Providers } from "./providers.js";
import { ACCESS_TOKEN_TTL_S, mcpResource, OAUTH_SCOPES, REFRESH_TOKEN_TTL_S } from "./scopes.js";

const isLocalCallback = (u: URL) =>
  u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);

export interface AuthConfig {
  db: Db;
  access: AccessService;
  baseURL: string;
  secret: string;
  providers: Providers;
  /** Off only in tests, which register many clients quickly. */
  rateLimit?: boolean;
  /** Fetches client metadata documents (CIMD). Tests swap in a fake. */
  fetchClientMetadata?: ClientMetadataResourceFetch;
}

export function createAuth({
  db,
  access,
  baseURL,
  secret,
  providers,
  rateLimit = true,
  fetchClientMetadata = fetchClientMetadataResource,
}: AuthConfig) {
  return betterAuth({
    appName: "Galley",
    baseURL,
    basePath: "/api/auth",
    secret,
    database: drizzleAdapter(db, { provider: "pg", schema, usePlural: false }),
    // People sign in elsewhere. No passwords for this app live here.
    emailAndPassword: { enabled: false },
    socialProviders: providers.social,
    user: {
      // Turns people away before anything about them is stored. Zitadel's roles
      // are only known once there is an account; the gate below checks them.
      validateUserInfo: ({ user, source }) => {
        if (source.oauth?.providerId === ZITADEL_PROVIDER_ID) return;
        const decision = access.decideEmail(user.email, user.emailVerified === true);
        if (!decision.ok)
          return { error: decision.code, errorDescription: DENY_MESSAGES[decision.code] };
      },
    },
    databaseHooks: {
      session: {
        create: {
          // The gate. Runs after the account row has the fresh ID token.
          before: async (s) => {
            const decision = await access.onSignIn(s.userId);
            if (!decision.ok) {
              throw new APIError("FORBIDDEN", {
                code: decision.code,
                message: DENY_MESSAGES[decision.code],
              });
            }
          },
        },
      },
    },
    hooks: {
      // A stored grant authorizes existing tokens, never a new authorization code.
      // Set the prompt only on entry so accepting the signed consent can finish the flow.
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/oauth2/authorize") return;
        const params = ctx.method === "POST" ? ctx.body : ctx.query;
        if (!params) return;
        const prompt: unknown = params.prompt;
        if (prompt === undefined) params.prompt = "consent";
        else if (typeof prompt === "string" && prompt.trim() && !/\b(consent|none)\b/.test(prompt))
          params.prompt = `${prompt} consent`;
      }),
    },
    session: {
      expiresIn: 60 * 60 * 24 * 14,
      updateAge: 60 * 60 * 24,
      // Off on purpose: a revoked session must stop working on the next request.
      cookieCache: { enabled: false },
    },
    account: {
      // Each sign-in stores Zitadel's latest tokens, so the gate sees current roles.
      updateAccountOnSignIn: true,
      accountLinking: {
        // The same address at another provider is the same person, if both verified it.
        enabled: true,
        trustedProviders: [],
        requireLocalEmailVerified: true,
      },
    },
    advanced: {
      database: { generateId: "uuid" },
      // The reverse proxy forwards the client address; rate limits key on it.
      ipAddress: { ipAddressHeaders: ["x-forwarded-for"] },
    },
    rateLimit: { enabled: rateLimit, window: 60, max: 200 },
    plugins: [
      // Galley is its own OAuth 2.1 authorization server for agents.
      mcp({
        loginPage: "/sign-in",
        consentPage: "/consent",
        resource: mcpResource(baseURL),
        scopes: [...OAUTH_SCOPES],
        // Opaque tokens, stored hashed: /mcp looks every one up, so revoking
        // a connection or a role takes effect on the very next call.
        disableJwtPlugin: true,
        storeTokens: "hashed",
        accessTokenExpiresIn: ACCESS_TOKEN_TTL_S,
        refreshTokenExpiresIn: REFRESH_TOKEN_TTL_S,
        enforcePerClientResources: true,
        refreshTokenReuseInterval: 0,
        clientPrivileges: () => false,
        resourcePrivileges: () => false,
        clientRegistrationDefaultResources: [mcpResource(baseURL)],
        clientRegistrationDefaultScopes: [...OAUTH_SCOPES],
        clientRegistrationAllowedScopes: [...OAUTH_SCOPES],
        clientRegistrationRequirePKCE: true,
        allowInsecureRedirectUri: isLocalCallback,
        // Loopback (Claude Code) and custom-scheme (Cursor) redirects make a native client.
        clientRegistrationDefaultApplicationType: "infer",
        // For clients without metadata documents (Cursor). Rate-limited; an
        // unused registration is deleted after 30 days.
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
      }),
      cimd({
        // HTTPS only, public addresses only (DNS pinned), no redirects, size and time limits.
        fetchClientMetadataResource: fetchClientMetadata,
        metadataProfile: "mcp-2026-07-28",
      }),
      genericOAuth({ config: providers.generic }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
