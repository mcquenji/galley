import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export interface Identity {
  sub: string;
  name: string;
  email: string;
  email_verified: boolean;
  /** Any other claims, such as Zitadel's roles. */
  [claim: string]: unknown;
}

/** A small OpenID Connect server that signs in whoever `next` names, without asking. */
export async function startIdp() {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: "jwk" }), kid: "1", alg: "RS256", use: "sig" };
  const codes = new Map<string, { identity: Identity; challenge: string; nonce: string | null }>();
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const idp = { url: "", next: null as Identity | null, stop: () => server.close() };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", idp.url);
    const json = (body: unknown, status = 200) =>
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (url.pathname.endsWith("/.well-known/openid-configuration"))
      return json({
        issuer: idp.url,
        authorization_endpoint: `${idp.url}/authorize`,
        token_endpoint: `${idp.url}/token`,
        jwks_uri: `${idp.url}/keys`,
        id_token_signing_alg_values_supported: ["RS256"],
      });
    if (url.pathname.endsWith("/keys")) return json({ keys: [jwk] });
    if (url.pathname.endsWith("/authorize") && idp.next) {
      const q = url.searchParams;
      const code = randomUUID();
      codes.set(code, {
        identity: idp.next,
        challenge: q.get("code_challenge") ?? "",
        nonce: q.get("nonce"),
      });
      const back = new URL(q.get("redirect_uri") ?? "");
      back.searchParams.set("code", code);
      back.searchParams.set("state", q.get("state") ?? "");
      return res.writeHead(302, { location: back.href }).end();
    }
    if (url.pathname.endsWith("/token")) {
      let text = "";
      for await (const chunk of req) text += chunk;
      const body = new URLSearchParams(text);
      const grant = codes.get(body.get("code") ?? "");
      codes.delete(body.get("code") ?? "");
      const proof = createHash("sha256")
        .update(body.get("code_verifier") ?? "")
        .digest("base64url");
      if (!grant || grant.challenge !== proof) return json({ error: "invalid_grant" }, 400);
      const basic = req.headers.authorization?.split(" ")[1];
      const aud =
        body.get("client_id") ??
        Buffer.from(basic ?? "", "base64")
          .toString()
          .split(":")[0];
      const now = Math.floor(Date.now() / 1000);
      const head = b64({ alg: "RS256", kid: "1", typ: "JWT" });
      const claims = b64({
        ...grant.identity,
        iss: idp.url,
        aud,
        iat: now,
        exp: now + 600,
        ...(grant.nonce ? { nonce: grant.nonce } : {}),
      });
      const signature = sign("sha256", Buffer.from(`${head}.${claims}`), privateKey);
      return json({
        access_token: randomUUID(),
        token_type: "Bearer",
        expires_in: 600,
        id_token: `${head}.${claims}.${signature.toString("base64url")}`,
      });
    }
    return json({ error: "not_found" }, 404);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  // With a path, like Keycloak's realms.
  idp.url = `http://localhost:${(server.address() as AddressInfo).port}/realms/test`;
  return idp;
}
