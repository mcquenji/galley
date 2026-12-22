/** OAuth scopes agents can ask for. */
export const AGENT_SCOPES = ["projects:read", "projects:write"] as const;
export type AgentScope = (typeof AGENT_SCOPES)[number];

/** Everything the authorization server knows; offline_access gives refresh tokens. */
export const OAUTH_SCOPES = [...AGENT_SCOPES, "offline_access"] as const;

/** The MCP endpoint, which is also the resource agent tokens are bound to (RFC 8707). */
export const mcpResource = (baseURL: string) => new URL("/mcp", baseURL).toString();

/** Access tokens are opaque and short; revoking a connection also stops them at once. */
export const ACCESS_TOKEN_TTL_S = 60 * 60;
/** Refresh tokens rotate on every use; an unused connection lapses after this. */
export const REFRESH_TOKEN_TTL_S = 60 * 60 * 24 * 60;
