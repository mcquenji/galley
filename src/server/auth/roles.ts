/**
 * Zitadel puts project roles in two claims when role assertion is on:
 *   urn:zitadel:iam:org:project:roles             (the client's own project)
 *   urn:zitadel:iam:org:project:{projectId}:roles (one per project in the audience)
 * Each is an object keyed by role, valued by {orgId: orgDomain}.
 */
export function rolesFromClaims(claims: Record<string, unknown>, projectId: string): string[] {
  const specific = claims[`urn:zitadel:iam:org:project:${projectId}:roles`];
  const generic = claims["urn:zitadel:iam:org:project:roles"];
  const source = isRecord(specific) ? specific : isRecord(generic) ? generic : null;
  return source ? Object.keys(source).sort() : [];
}

/**
 * Reads a JWT's payload without checking its signature. Only for ID tokens
 * this server just received from Zitadel's token endpoint over TLS.
 */
export function decodeJwtClaims(jwt: string | null | undefined): Record<string, unknown> | null {
  const payload = jwt?.split(".")[1];
  if (!payload) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
