import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { type AddressInfo, createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { serve } from "@hono/node-server";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { sql } from "drizzle-orm";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import WebSocket from "ws";
import * as syncProtocol from "y-protocols/sync";
import * as Y from "yjs";
import { AWARENESS, type Me, type ServerEvent, SYNC } from "../../shared/protocol.js";
import { createApp } from "../app.js";
import { compose } from "../compose.js";
import { createDb, runMigrations, schema } from "../db/index.js";
import { createSessionCookie } from "../dev/cookie.js";
import { loadEnv } from "../env.js";
import { createLogger } from "../logger.js";
import { mountSockets } from "../sockets.js";
import { type Identity, startIdp } from "./idp.js";

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as AddressInfo;
      s.close(() => resolve(port));
    });
  });

/** The whole server against the test database, on a real port. */
export async function startServer() {
  const port = await freePort();
  const dataDir = await mkdtemp(path.join(tmpdir(), "galley-test-"));
  const secret = "test-secret-test-secret-test-secret-1234";
  const base = `http://localhost:${port}`;
  const idp = await startIdp();
  const env = loadEnv({
    NODE_ENV: "test",
    DATABASE_URL:
      process.env.TEST_DATABASE_URL ?? "postgres://galley:galley@localhost:5437/galley_test",
    BETTER_AUTH_URL: base,
    BETTER_AUTH_SECRET: secret,
    ZITADEL_ISSUER: idp.url,
    ZITADEL_CLIENT_ID: "test",
    ZITADEL_PROJECT_ID: "1",
    OIDC_ISSUER: idp.url,
    OIDC_CLIENT_ID: "galley",
    OIDC_CLIENT_SECRET: "shh",
    ACCESS_EMAILS: "@example.org, guest@example.com",
    DATA_DIR: dataDir,
    LOG_LEVEL: process.env.TEST_LOG ?? "fatal",
  });
  const { db, pool } = createDb(env.DATABASE_URL);
  await db.execute(
    sql`drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;`,
  );
  await runMigrations(db, "drizzle");
  const deps = await compose(env, db, createLogger(env.LOG_LEVEL));
  const app = createApp({
    deps,
    publicDir: "/nonexistent",
    drawioDir: "/nonexistent",
    pdfjsDir: ".tools/pdfjs",
    ready: async () => true,
  });
  const server = serve({ fetch: app.fetch, port }) as Server;
  mountSockets(server, deps, 500);

  return {
    base,
    db,
    deps,
    idp,
    /** Goes through the whole sign-in, like a browser. */
    async signIn(provider: string, identity: Identity) {
      idp.next = identity;
      const jar = new Map<string, string>();
      const go = async (url: string, init: RequestInit = {}) => {
        const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
        const res = await fetch(url, {
          ...init,
          redirect: "manual",
          headers: { ...init.headers, cookie, origin: base },
        });
        for (const c of res.headers.getSetCookie()) {
          const [pair = ""] = c.split(";");
          const at = pair.indexOf("=");
          jar.set(pair.slice(0, at), pair.slice(at + 1));
        }
        return res;
      };
      const start = await go(`${base}/api/auth/sign-in/social`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider, callbackURL: "/", errorCallbackURL: "/sign-in" }),
      });
      const { url } = (await start.json()) as { url: string };
      const callback = (await fetch(url, { redirect: "manual" })).headers.get("location") ?? "";
      const end = new URL((await go(callback)).headers.get("location") ?? "", base);
      const me = await go(`${base}/api/me`);
      return {
        error: end.searchParams.get("error"),
        me: me.ok ? ((await me.json()) as Me) : null,
        status: async () => (await go(`${base}/api/me`)).status,
      };
    },
    async user(name: string, roles = ["student"]) {
      const [u] = await db
        .insert(schema.user)
        .values({ name, email: `${name.toLowerCase()}@example.org` })
        .returning();
      if (!u) throw new Error("no user");
      const checkedAt = new Date(Date.now() + 3_600_000);
      await db.insert(schema.userAccess).values({ userId: u.id, roles, checkedAt });
      const cookie = await createSessionCookie(db, secret, u.id);
      const api = async (method: string, p: string, body?: unknown, raw?: Uint8Array) => {
        const res = await fetch(`${base}/api${p}`, {
          method,
          headers: { cookie, origin: base, "content-type": "application/json" },
          ...(raw
            ? { body: raw as Uint8Array<ArrayBuffer> }
            : body !== undefined
              ? { body: JSON.stringify(body) }
              : {}),
        });
        return res;
      };
      const json = async <T = Record<string, unknown>>(m: string, p: string, b?: unknown) => {
        const res = await api(m, p, b);
        const data = await res.json();
        if (!res.ok) throw new Error(`${res.status} ${JSON.stringify(data)}`);
        return data as T;
      };
      return { ...u, cookie, api, json };
    },
    async stop() {
      await deps.rooms.shutdown();
      server.closeAllConnections();
      server.close();
      idp.stop();
      await pool.end();
      await rm(dataDir, { recursive: true, force: true });
    },
  };
}
export type TestServer = Awaited<ReturnType<typeof startServer>>;

/** A browser's side of the project socket. */
export async function openEditor(s: TestServer, cookie: string, projectId: string) {
  const doc = new Y.Doc();
  const events: ServerEvent[] = [];
  const ws = new WebSocket(`${s.base.replace("http", "ws")}/api/projects/${projectId}/socket`, {
    headers: { cookie, origin: s.base },
  });
  let next = 0;
  const waiting = new Map<number, (r: { result?: unknown; error?: string }) => void>();
  const sendFrame = (write: (e: encoding.Encoder) => void) => {
    const e = encoding.createEncoder();
    encoding.writeVarUint(e, SYNC);
    write(e);
    ws.send(encoding.toUint8Array(e));
  };
  let synced = () => {};
  const ready = new Promise<void>((r) => {
    synced = r;
  });
  ws.on("message", (data: Buffer, binary) => {
    if (!binary) {
      const m = JSON.parse(data.toString());
      if (m.event) events.push(m);
      else waiting.get(m.id)?.(m);
      return;
    }
    const d = decoding.createDecoder(data);
    if (decoding.readVarUint(d) === AWARENESS) return;
    const reply = encoding.createEncoder();
    encoding.writeVarUint(reply, SYNC);
    const type = syncProtocol.readSyncMessage(d, reply, doc, "server");
    if (encoding.length(reply) > 1) ws.send(encoding.toUint8Array(reply));
    if (type === syncProtocol.messageYjsSyncStep2) synced();
  });
  doc.on("update", (u: Uint8Array, origin) => {
    if (origin !== "server") sendFrame((e) => syncProtocol.writeUpdate(e, u));
  });
  await new Promise<void>((resolve, reject) => {
    ws.on("open", resolve);
    ws.on("error", reject);
  });
  sendFrame((e) => syncProtocol.writeSyncStep1(e, doc));
  await ready;
  return {
    doc,
    ws,
    events,
    sendFrame,
    request(method: string, params: unknown) {
      const id = ++next;
      return new Promise<{ result?: unknown; error?: string }>((resolve) => {
        waiting.set(id, resolve);
        ws.send(JSON.stringify({ id, method, params }));
      });
    },
    async event<E extends ServerEvent["event"]>(
      name: E,
      match: (e: Extract<ServerEvent, { event: E }>) => boolean = () => true,
    ) {
      return until(
        () =>
          events.find(
            (e): e is Extract<ServerEvent, { event: E }> => e.event === name && match(e as never),
          ),
        `event ${name}`,
      );
    },
  };
}

export async function until<T>(fn: () => T | Promise<T>, what = "condition", ms = 15_000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v as NonNullable<T>;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

const REDIRECT = "http://127.0.0.1:33418/callback";

/** Connects an agent the way Claude Code does: register, authorize, consent, token. */
export async function connectAgent(s: TestServer, cookie: string, scope: string) {
  const headers = { "content-type": "application/json", cookie, origin: s.base };
  const reg = await fetch(`${s.base}/api/auth/oauth2/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "Test Agent",
      redirect_uris: [REDIRECT],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    }),
  });
  const { client_id } = (await reg.json()) as { client_id: string };
  const verifier = randomBytes(32).toString("base64url");
  const q = new URLSearchParams({
    response_type: "code",
    client_id,
    redirect_uri: REDIRECT,
    scope,
    state: "xyz",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    resource: `${s.base}/mcp`,
  });
  const auth = await fetch(`${s.base}/api/auth/oauth2/authorize?${q}`, {
    headers: { cookie },
    redirect: "manual",
  });
  // Scripts (fetch) get the address as JSON, a browser gets a redirect.
  const next = auth.headers.get("location") ?? ((await auth.json()) as { url?: string }).url ?? "";
  const consentUrl = new URL(next, s.base);
  if (consentUrl.pathname !== "/consent")
    throw new Error(`no consent page: ${auth.status} ${consentUrl}`);
  const consent = await fetch(`${s.base}/api/auth/oauth2/consent`, {
    method: "POST",
    headers,
    body: JSON.stringify({ accept: true, oauth_query: consentUrl.search.slice(1) }),
  });
  const { url } = (await consent.json()) as { url: string };
  const code = new URL(url).searchParams.get("code") ?? "";
  const token = await fetch(`${s.base}/api/auth/oauth2/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: REDIRECT,
      client_id,
      code_verifier: verifier,
      resource: `${s.base}/mcp`,
    }).toString(),
  });
  const t = (await token.json()) as { access_token?: string };
  if (!t.access_token) throw new Error(`no token: ${JSON.stringify(t)}`);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${s.base}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${t.access_token}` } },
    }),
  );
  return {
    clientId: client_id,
    token: t.access_token,
    client,
    async call(name: string, args: Record<string, unknown>) {
      const r = (await client.callTool({ name, arguments: args })) as {
        isError?: boolean;
        content: { type: string; text?: string; mimeType?: string }[];
      };
      return { error: r.isError ?? false, text: r.content[0]?.text ?? "", content: r.content };
    },
  };
}
