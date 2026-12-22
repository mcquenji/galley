import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { compress } from "hono/compress";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import { createApi, type Deps } from "./api.js";
import { UserError } from "./errors.js";
import { mountMcp } from "./mcp/route.js";
import type { Format } from "./projects/exports.js";
import { contentDisposition } from "./typst/cli.js";

export interface AppOptions {
  deps: Deps;
  publicDir: string;
  drawioDir: string;
  ready: () => Promise<boolean>;
}

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  // CodeMirror and React Aria set styles at runtime.
  "style-src 'self' 'unsafe-inline'",
  // Pictures of Typst Universe templates come from the registry.
  "img-src 'self' data: blob: https://packages.typst.org",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-src 'self' blob:",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "object-src 'none'",
].join("; ");

/** draw.io runs in its own sandbox, without access to Galley or other sites. */
const DRAWIO_CSP = (origin: string) =>
  [
    "sandbox allow-scripts allow-popups allow-forms allow-modals allow-downloads",
    `default-src ${origin} 'unsafe-inline' 'unsafe-eval' data: blob:`,
    "frame-ancestors 'self'",
  ].join("; ");

export function createApp({ deps, publicDir, drawioDir, ready }: AppOptions) {
  const app = new Hono();
  const origin = new URL(deps.baseURL).origin;

  app.use(
    secureHeaders({
      crossOriginEmbedderPolicy: false,
      crossOriginResourcePolicy: false,
      crossOriginOpenerPolicy: "same-origin-allow-popups",
      xFrameOptions: false,
      referrerPolicy: "same-origin",
    }),
  );
  app.use(compress());

  app.onError((e, c) => {
    if (e instanceof UserError) return c.text(e.message, e.status);
    deps.log.error({ err: e, path: c.req.path.split("/", 2).join("/") }, "unhandled error");
    return c.json({ error: "Something went wrong on the server." }, 500);
  });

  app.get("/healthz", (c) => c.json({ status: "ok" }));
  app.get("/readyz", async (c) => {
    const ok = await ready();
    return c.json({ status: ok ? "ready" : "not_ready" }, ok ? 200 : 503);
  });

  app.on(["GET", "POST"], "/api/auth/*", (c) => deps.auth.handler(c.req.raw));
  app.route("/api", createApi(deps));
  mountMcp(app, deps);

  /** Links that agents hand out. The ticket stands in for the session. */
  app.get("/download/:ticket", async (c) => {
    const t = deps.tickets.read("download", c.req.param("ticket"));
    if (!t?.project || !t.user) throw new UserError(403, "This download link has expired.");
    const allowed = await deps.access.check(t.user);
    if (!allowed.ok) throw new UserError(403, "This download link no longer works.");
    await deps.projects.need(t.user, t.project, "viewer");
    const r = await deps.rooms.use(t.project, (room) => deps.exports.run(room, t.format as Format));
    return c.body(r.data as Uint8Array<ArrayBuffer>, 200, {
      "Content-Type": r.type,
      "Content-Disposition": contentDisposition(r.name),
      "Cache-Control": "no-store",
    });
  });

  app.use("/drawio/*", cors({ origin: "*" }), async (c, next) => {
    await next();
    c.header("Content-Security-Policy", DRAWIO_CSP(origin));
    c.header("Cache-Control", "public, max-age=86400");
  });
  app.use(
    "/drawio/*",
    serveStatic({ root: drawioDir, rewriteRequestPath: (p) => p.replace(/^\/drawio/, "") }),
  );
  app.get("/drawio/*", (c) => c.notFound());

  if (existsSync(publicDir)) {
    app.use("*", async (c, next) => {
      c.header("Content-Security-Policy", CSP);
      c.header(
        "Cache-Control",
        c.req.path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
      );
      await next();
    });
    app.use("*", serveStatic({ root: publicDir }));
    const index = path.join(publicDir, "index.html");
    app.get("*", async (c) => {
      if (path.extname(c.req.path)) return c.notFound();
      return c.html(await readFile(index, "utf8"));
    });
  }
  return app;
}
