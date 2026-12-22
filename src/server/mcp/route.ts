import { oauthProviderAuthServerMetadata } from "@better-auth/oauth-provider";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { eq } from "drizzle-orm";
import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Deps } from "../api.js";
import { DENY_MESSAGES } from "../auth/access.js";
import { clientLabel } from "../auth/connections.js";
import { mcpResource, OAUTH_SCOPES } from "../auth/scopes.js";
import { oauthClient, user } from "../db/schema/index.js";
import { touchUsage, verifyAgentToken } from "./token.js";
import { buildMcpServer } from "./tools.js";

interface AgentExtra {
  userId: string;
  label: string;
  scopes: string[];
}

/**
 * Mounts /mcp and the OAuth discovery documents. Agents authenticate with
 * opaque bearer tokens issued by Galley's own authorization server; every
 * call re-checks the token, the user's consent and the Zitadel role.
 */
export function mountMcp(app: Hono, deps: Deps) {
  const resource = mcpResource(deps.baseURL);
  const metadataUrl = new URL("/.well-known/oauth-protected-resource/mcp", deps.baseURL).toString();

  /** RFC 6750 / RFC 9728 challenge pointing clients at the resource metadata. */
  const challenge = (error?: string) =>
    new Response(
      JSON.stringify(
        error
          ? { error: "invalid_token", error_description: error }
          : { error: "unauthorized", error_description: "Connect this app with OAuth first." },
      ),
      {
        status: 401,
        headers: {
          "content-type": "application/json",
          "www-authenticate": `Bearer ${[
            `resource_metadata="${metadataUrl}"`,
            `scope="${OAUTH_SCOPES.join(" ")}"`,
            ...(error ? [`error="invalid_token"`, `error_description="${error}"`] : []),
          ].join(", ")}`,
        },
      },
    );

  const mcp = createMcpHandler(
    (ctx) => {
      const extra = ctx.authInfo?.extra as AgentExtra | undefined;
      if (!extra) throw new Error("unauthenticated MCP request");
      return buildMcpServer({
        ...deps,
        actor: { userId: extra.userId, label: extra.label },
        scopes: new Set(extra.scopes),
      });
    },
    { onerror: (err) => deps.log.warn({ err }, "mcp error") },
  );

  app.on(["GET", "POST", "DELETE"], "/mcp", bodyLimit({ maxSize: 8 * 1024 * 1024 }), async (c) => {
    const token = /^Bearer\s+(\S+)$/i.exec(c.req.header("authorization") ?? "")?.[1];
    if (!token) return challenge();
    const grant = await verifyAgentToken(deps.db, token, resource);
    if (!grant) return challenge("The token is expired, revoked or not for this server.");
    const decision = await deps.access.check(grant.userId);
    if (!decision.ok) return challenge(DENY_MESSAGES[decision.code]);
    await touchUsage(deps.db, grant.userId, grant.clientId);
    const [person] = await deps.db
      .select({ name: user.name })
      .from(user)
      .where(eq(user.id, grant.userId));
    const [client] = await deps.db
      .select({ name: oauthClient.name, uri: oauthClient.uri, clientId: oauthClient.clientId })
      .from(oauthClient)
      .where(eq(oauthClient.clientId, grant.clientId));
    const res = await mcp.fetch(c.req.raw, {
      authInfo: {
        token,
        clientId: grant.clientId,
        scopes: [...grant.scopes],
        resource: new URL(resource),
        extra: {
          userId: grant.userId,
          label: `${client ? clientLabel(client).slice(0, 60) : "An app"} (for ${person?.name ?? "someone"})`,
          scopes: [...grant.scopes],
        } satisfies AgentExtra,
      },
    });
    res.headers.set("Cache-Control", "no-store");
    return res;
  });

  // Discovery. The mcp() plugin answers RFC 9728 resource metadata itself.
  app.get("/.well-known/oauth-protected-resource/*", (c) => deps.auth.handler(c.req.raw));
  app.get("/.well-known/oauth-protected-resource", (c) => deps.auth.handler(c.req.raw));
  const asMetadata = oauthProviderAuthServerMetadata(deps.auth);
  app.get("/.well-known/oauth-authorization-server", (c) => asMetadata(c.req.raw));
  app.get("/.well-known/oauth-authorization-server/api/auth", (c) => asMetadata(c.req.raw));
  // Not an OpenID provider; answer other probes with JSON, not the web app.
  app.all("/.well-known/*", (c) => c.json({ error: "not_found" }, 404));
}
