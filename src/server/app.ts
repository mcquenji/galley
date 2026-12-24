import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { compress } from "hono/compress";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import { createApi, type Deps } from "./api.js";
import { UserError } from "./errors.js";
import { mountMcp } from "./mcp/route.js";
import { readZip } from "./projects/content.js";
import type { Format } from "./projects/exports.js";
import { contentDisposition } from "./typst/cli.js";

export interface AppOptions {
  deps: Deps;
  publicDir: string;
  drawioDir: string;
  /** What the viewer for LaTeX documents draws with. */
  pdfjsDir: string;
  ready: () => Promise<boolean>;
}

const MAX_UPLOAD = 100 * 1024 * 1024;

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

export function createApp({ deps, publicDir, drawioDir, pdfjsDir, ready }: AppOptions) {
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
  // Before the API, which needs a session.
  app.get("/api/sign-in-providers", (c) => c.json(deps.signInProviders));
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

  app.put(
    "/upload/:ticket",
    bodyLimit({
      maxSize: MAX_UPLOAD,
      onError: () => {
        throw new UserError(413, "Uploads can be up to 100 MB, and single files up to 25 MB.");
      },
    }),
    async (c) => {
      const t = deps.tickets.read("upload", c.req.param("ticket"));
      if (!t?.project || !t.user || !t.app || !t.path)
        throw new UserError(403, "This upload link has expired.");
      const allowed = await deps.access.check(t.user);
      if (!allowed.ok) throw new UserError(403, "This upload link no longer works.");
      await deps.projects.need(t.user, t.project, "editor");
      const data = new Uint8Array(await c.req.arrayBuffer());
      if (!data.length) throw new UserError(422, "The file is empty.");
      const by = { userId: t.user, label: t.app };
      const target = t.path;
      const files = target.endsWith("/") ? await readZip(data, true) : null;
      return deps.rooms.use(t.project, async (room) => {
        await deps.versions.beforeAgent(room, by.label);
        if (!files) {
          const r = await deps.projects.upload(room, by, target, data);
          return c.text(`Saved ${r.path}.\n`);
        }
        const count = await deps.projects.unpack(room, by, target, files);
        return c.text(`Saved ${count} ${count === 1 ? "file" : "files"}.\n`);
      });
    },
  );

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

  // The preview's frame has no origin of its own, so it counts as another site.
  app.use("/pdfjs/*", cors({ origin: "*" }), async (c, next) => {
    await next();
    c.header("Cache-Control", "public, max-age=86400");
  });
  app.use(
    "/pdfjs/*",
    serveStatic({ root: pdfjsDir, rewriteRequestPath: (p) => p.replace(/^\/pdfjs/, "") }),
  );
  app.get("/pdfjs/*", (c) => c.notFound());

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
