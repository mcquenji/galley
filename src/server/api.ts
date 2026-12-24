import { eq } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { baseName, languageOf } from "../shared/doc.js";
import type { Me, Settings, SignInProvider } from "../shared/protocol.js";
import { type AccessService, DENY_MESSAGES } from "./auth/access.js";
import type { Auth } from "./auth/auth.js";
import { listConnections, revokeConnection } from "./auth/connections.js";
import type { Db } from "./db/index.js";
import { userSettings } from "./db/schema/index.js";
import { UserError } from "./errors.js";
import { viewerPage, viewerPolicy } from "./latex/viewer.js";
import type { Logger } from "./logger.js";
import { MAX_FILE, readZip } from "./projects/content.js";
import { type Exports, FORMATS, type Format, inlineType } from "./projects/exports.js";
import type { Actor, Projects } from "./projects/service.js";
import type { Starters } from "./projects/starters.js";
import type { Universe } from "./projects/universe.js";
import type { Versions } from "./projects/versions.js";
import { previewPage } from "./rooms/preview.js";
import type { Room } from "./rooms/room.js";
import type { Rooms } from "./rooms/rooms.js";
import type { Tickets } from "./tickets.js";
import { contentDisposition } from "./typst/cli.js";

export interface Deps {
  db: Db;
  auth: Auth;
  signInProviders: SignInProvider[];
  access: AccessService;
  rooms: Rooms;
  projects: Projects;
  versions: Versions;
  exports: Exports;
  starters: Starters;
  universe: Universe;
  tickets: Tickets;
  baseURL: string;
  log: Logger;
}

type Env = { Variables: { me: Me; actor: Actor } };

const PREVIEW_TICKET_MS = 24 * 60 * 60_000;

/** The signed-in user, or a Response that says why not. */
export async function authenticate(deps: Pick<Deps, "auth" | "access">, headers: Headers) {
  const s = await deps.auth.api.getSession({ headers });
  if (!s) return { ok: false as const, status: 401 as const, message: "Sign in to continue." };
  const d = await deps.access.check(s.user.id);
  if (!d.ok) return { ok: false as const, status: 403 as const, message: DENY_MESSAGES[d.code] };
  const { id, name, email, image } = s.user;
  return { ok: true as const, me: { id, name, email, image: image ?? null } };
}

const Source = z.discriminatedUnion("from", [
  z.object({ from: z.literal("blank"), language: z.enum(["typst", "latex"]).optional() }),
  z.object({ from: z.literal("starter"), slug: z.string().max(80) }),
  z.object({ from: z.literal("project"), id: z.uuid() }),
  z.object({ from: z.literal("universe"), name: z.string().max(100) }),
]);
const Create = z.object({
  name: z.string().max(500),
  source: Source,
  folderId: z.uuid().nullish(),
  template: z.object({ description: z.string().max(1000), shared: z.boolean() }).optional(),
});
const Patch = z.object({
  name: z.string().max(500).optional(),
  description: z.string().max(1000).optional(),
  shared: z.boolean().optional(),
  trashed: z.boolean().optional(),
  folderId: z.uuid().nullable().optional(),
});
const MemberRole = z.enum(["editor", "viewer"]);

export function createApi(deps: Deps) {
  const { projects, rooms, versions } = deps;
  const app = new Hono<Env>();

  app.onError((e, c) => {
    if (e instanceof UserError) return c.json({ error: e.message }, e.status);
    if (e instanceof z.ZodError)
      return c.json({ error: "This request is not valid.", issues: e.issues }, 400);
    deps.log.error({ err: e, path: c.req.path }, "unhandled error");
    return c.json({ error: "Something went wrong on the server. Try again." }, 500);
  });

  app.use("*", async (c, next) => {
    // Cookies are SameSite=Lax already; this also stops same-site pages.
    if (c.req.method !== "GET" && c.req.header("origin") !== new URL(deps.baseURL).origin)
      return c.json({ error: "Wrong origin." }, 403);
    const a = await authenticate(deps, c.req.raw.headers);
    if (!a.ok) return c.json({ error: a.message }, a.status);
    c.set("me", a.me);
    c.set("actor", { userId: a.me.id, label: a.me.name });
    c.header("Cache-Control", "no-store");
    await next();
  });

  const body = async <S extends z.ZodType>(c: Context<Env>, schema: S): Promise<z.output<S>> =>
    schema.parse(await c.req.json().catch(() => null));
  const id = (c: Context<Env>) => c.req.param("id") ?? "";
  /** Checks the role, then runs `fn` with the open project. */
  const inRoom = async <T>(
    c: Context<Env>,
    role: "viewer" | "editor" | "owner",
    fn: (room: Room) => Promise<T> | T,
  ): Promise<T> => {
    await projects.need(c.get("me").id, id(c), role);
    return rooms.use(id(c), fn);
  };

  app.get("/me", (c) => c.json(c.get("me")));
  app.get("/settings", async (c) => {
    const [row] = await deps.db
      .select()
      .from(userSettings)
      .where(eq(userSettings.userId, c.get("me").id));
    return c.json({ formatOnSave: row?.formatOnSave ?? false } satisfies Settings);
  });
  app.patch("/settings", async (c) => {
    const b = await body(c, z.object({ formatOnSave: z.boolean() }));
    await deps.db
      .insert(userSettings)
      .values({ userId: c.get("me").id, ...b })
      .onConflictDoUpdate({ target: userSettings.userId, set: b });
    return c.json({ ok: true });
  });
  app.get("/library", async (c) => c.json(await projects.library(c.get("me").id)));
  app.get("/people", async (c) =>
    c.json(await projects.people(c.get("me").id, c.req.query("q") ?? "")),
  );

  // ── Projects ───────────────────────────────────────────────────────────

  app.post("/projects", async (c) => {
    const b = await body(c, Create);
    return c.json({
      id: await projects.create(c.get("actor"), {
        name: b.name,
        source: b.source,
        folderId: b.folderId ?? null,
        ...(b.template ? { template: b.template } : {}),
      }),
    });
  });
  app.post("/import", bodyLimit({ maxSize: 100 * 1024 * 1024, onError: tooLarge }), async (c) => {
    const files = await readZip(new Uint8Array(await c.req.arrayBuffer()));
    if (!files.size) throw new UserError(422, "This archive is empty.");
    const main = c.req.query("main");
    if (main && (files.get(main)?.kind !== "text" || !languageOf(main)))
      throw new UserError(422, `There is no "${main.slice(0, 100)}" that could be the main file.`);
    return c.json({
      id: await projects.create(c.get("actor"), {
        name: c.req.query("name") ?? "Imported project",
        source: { from: "files", files, ...(main ? { main } : {}) },
        folderId: c.req.query("folder") ?? null,
      }),
    });
  });
  app.get("/projects/:id", async (c) => c.json(await projects.summary(c.get("me").id, id(c))));
  app.patch("/projects/:id", async (c) => {
    const b = await body(c, Patch);
    const me = c.get("me").id;
    if (b.name !== undefined) await projects.rename(me, id(c), b.name);
    if (b.description !== undefined || b.shared !== undefined)
      await projects.setTemplate(me, id(c), {
        ...(b.description !== undefined ? { description: b.description } : {}),
        ...(b.shared !== undefined ? { shared: b.shared } : {}),
      });
    if (b.folderId !== undefined) await projects.place(me, id(c), b.folderId);
    if (b.trashed !== undefined) await projects.setTrashed(me, id(c), b.trashed);
    return c.json({ ok: true });
  });
  app.delete("/projects/:id", async (c) => {
    await projects.deleteForever(c.get("me").id, id(c));
    return c.json({ ok: true });
  });
  app.get("/projects/:id/thumbnail", async (c) => {
    const png = await projects.thumbnail(c.get("me").id, id(c));
    if (!png) return c.notFound();
    return c.body(png as Uint8Array<ArrayBuffer>, 200, {
      "Content-Type": "image/png",
      "Cache-Control": "private, max-age=31536000, immutable",
    });
  });

  // ── Folders ────────────────────────────────────────────────────────────

  app.post("/folders", async (c) => {
    const b = await body(c, z.object({ name: z.string(), parentId: z.uuid().nullable() }));
    return c.json({ id: await projects.createFolder(c.get("me").id, b.name, b.parentId) });
  });
  app.patch("/folders/:id", async (c) => {
    const b = await body(
      c,
      z.object({ name: z.string().optional(), parentId: z.uuid().nullable().optional() }),
    );
    await projects.updateFolder(c.get("me").id, id(c), {
      ...(b.name !== undefined ? { name: b.name } : {}),
      ...(b.parentId !== undefined ? { parentId: b.parentId } : {}),
    });
    return c.json({ ok: true });
  });
  app.delete("/folders/:id", async (c) => {
    await projects.deleteFolder(c.get("me").id, id(c));
    return c.json({ ok: true });
  });

  // ── Sharing ────────────────────────────────────────────────────────────

  app.get("/projects/:id/sharing", async (c) =>
    c.json(await projects.sharing(c.get("me").id, id(c))),
  );
  app.put("/projects/:id/members/:userId", async (c) => {
    const b = await body(c, z.object({ role: MemberRole.nullable() }));
    const member = z.uuid().parse(c.req.param("userId"));
    await projects.setMember(c.get("me").id, id(c), member, b.role);
    return c.json({ ok: true });
  });
  app.put("/projects/:id/link", async (c) => {
    const b = await body(c, z.object({ role: MemberRole, on: z.boolean() }));
    return c.json({ token: await projects.setLink(c.get("me").id, id(c), b.role, b.on) });
  });
  app.post("/join", async (c) => {
    const b = await body(c, z.object({ token: z.string().max(100) }));
    return c.json({ id: await projects.join(c.get("me").id, b.token) });
  });

  // ── Files ──────────────────────────────────────────────────────────────

  app.post("/projects/:id/files", async (c) => {
    const b = await body(c, z.object({ path: z.string(), text: z.string().nullable() }));
    return c.json({
      id: await inRoom(c, "editor", (r) => projects.createEntry(r, c.get("actor"), b.path, b.text)),
    });
  });
  app.put(
    "/projects/:id/upload",
    bodyLimit({ maxSize: MAX_FILE + 1024, onError: tooLarge }),
    async (c) => {
      const data = new Uint8Array(await c.req.arrayBuffer());
      const path = c.req.query("path") ?? "";
      const replaces = c.req.query("replaces")?.split(",");
      return c.json(
        await inRoom(c, "editor", (r) => projects.upload(r, c.get("actor"), path, data, replaces)),
      );
    },
  );
  app.post("/projects/:id/move", async (c) => {
    const b = await body(c, z.object({ from: z.string(), to: z.string() }));
    const references = await inRoom(c, "editor", (r) =>
      projects.move(r, c.get("actor"), b.from, b.to),
    );
    return c.json({ references });
  });
  app.post("/projects/:id/remove", async (c) => {
    const b = await body(c, z.object({ path: z.string() }));
    // The dialog promises that the history has it.
    await inRoom(c, "editor", (r) =>
      versions.keeping(r, c.get("me").name, () => projects.remove(r, c.get("actor"), b.path)),
    );
    return c.json({ ok: true });
  });
  app.post("/projects/:id/main", async (c) => {
    const b = await body(c, z.object({ path: z.string() }));
    await inRoom(c, "editor", (r) => projects.setMain(r, c.get("actor"), b.path));
    return c.json({ ok: true });
  });
  app.get("/projects/:id/blob/:hash", async (c) => {
    await projects.need(c.get("me").id, id(c), "viewer");
    const hash = c.req.param("hash");
    const data = (await versions.contents(id(c), [hash])).get(hash);
    if (!data) return c.notFound();
    const name = baseName(c.req.query("name") ?? hash);
    const type = c.req.query("download") === undefined ? inlineType(name) : null;
    return c.body(data as Uint8Array<ArrayBuffer>, 200, {
      "Content-Type": type ?? "application/octet-stream",
      "Content-Disposition": contentDisposition(name, type !== null),
      // An uploaded SVG must not be able to run anything.
      "Content-Security-Policy":
        "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:",
      "Cache-Control": "private, max-age=31536000, immutable",
    });
  });

  // ── Exports ────────────────────────────────────────────────────────────

  app.get("/projects/:id/export", async (c) => {
    const format = c.req.query("format") as Format;
    if (!FORMATS.includes(format)) throw new UserError(400, "Unknown format.");
    const versionId = c.req.query("version");
    const r = await inRoom(c, "viewer", (room) =>
      deps.exports.run(room, format, { versionId, pages: c.req.query("pages") || undefined }),
    );
    return c.body(r.data as Uint8Array<ArrayBuffer>, 200, {
      "Content-Type": r.type,
      "Content-Disposition": contentDisposition(
        r.name,
        format === "pdf" && c.req.query("inline") !== undefined,
      ),
    });
  });

  // ── Versions ───────────────────────────────────────────────────────────

  app.get("/projects/:id/versions", async (c) => {
    await projects.need(c.get("me").id, id(c), "viewer");
    return c.json(await versions.list(id(c)));
  });
  app.post("/projects/:id/versions", async (c) => {
    const b = await body(c, z.object({ name: z.string().trim().min(1).max(120) }));
    return c.json(
      await inRoom(c, "editor", (r) => versions.create(r, "named", b.name, c.get("me").name)),
    );
  });
  app.get("/projects/:id/versions/:version", async (c) => {
    await projects.need(c.get("me").id, id(c), "viewer");
    return c.json(await versions.get(id(c), z.uuid().parse(c.req.param("version"))));
  });
  app.patch("/projects/:id/versions/:version", async (c) => {
    await projects.need(c.get("me").id, id(c), "editor");
    const b = await body(c, z.object({ name: z.string().trim().max(120) }));
    await versions.rename(id(c), z.uuid().parse(c.req.param("version")), b.name || null);
    return c.json({ ok: true });
  });
  app.post("/projects/:id/versions/:version/restore", async (c) => {
    const version = z.uuid().parse(c.req.param("version"));
    await inRoom(c, "editor", (r) => versions.restore(r, version, c.get("actor")));
    return c.json({ ok: true });
  });

  // ── Preview ────────────────────────────────────────────────────────────

  app.get("/projects/:id/preview", async (c) => {
    const connection = c.req.query("connection") ?? "";
    const own = new URL(deps.baseURL).origin;
    const { page, socket, isLatex } = await inRoom(c, "viewer", async (room) => {
      if (!room.preview || !room.connections.has(connection))
        throw new UserError(409, "The preview is not ready yet.");
      const ticket = deps.tickets.issue(
        "preview",
        { project: room.id, user: c.get("me").id, connection },
        PREVIEW_TICKET_MS,
      );
      const socket = new URL(`/api/preview/${ticket}`, deps.baseURL).href.replace(/^http/, "ws");
      const { port } = room.preview;
      return {
        page: port === null ? viewerPage(own, socket) : await previewPage(port, socket),
        socket: new URL(socket).origin,
        isLatex: port === null,
      };
    });
    c.header(
      "Content-Security-Policy",
      isLatex
        ? viewerPolicy(own, socket)
        : [
            "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox",
            "default-src 'none'",
            "script-src 'unsafe-inline' 'wasm-unsafe-eval' data: blob:",
            "style-src 'unsafe-inline'",
            "img-src data: blob:",
            "font-src data: blob:",
            `connect-src ${socket} data: blob:`,
            "frame-ancestors 'self'",
          ].join("; "),
    );
    return c.html(page);
  });
  app.post("/projects/:id/restart", async (c) => {
    await inRoom(c, "viewer", (r) => r.restartLanguageServer());
    return c.json({ ok: true });
  });

  // ── Templates ──────────────────────────────────────────────────────────

  app.get("/universe", async (c) => c.json(await deps.universe.search(c.req.query("q") ?? "")));
  app.get("/starters/:slug", async (c) => {
    const png = await deps.starters.picture(c.req.param("slug"));
    return c.body(png as Uint8Array<ArrayBuffer>, 200, {
      "Content-Type": "image/png",
      "Cache-Control": "private, max-age=3600",
    });
  });

  // ── Connected apps ─────────────────────────────────────────────────────

  app.get("/connections", async (c) => c.json(await listConnections(deps.db, c.get("me").id)));
  app.delete("/connections", async (c) => {
    const b = await body(c, z.object({ clientId: z.string().max(2048) }));
    await revokeConnection(deps.db, c.get("me").id, b.clientId);
    return c.json({ ok: true });
  });

  app.all("*", (c) => c.json({ error: "There is nothing here." }, 404));
  return app;
}

const tooLarge = () => {
  throw new UserError(413, "This file is too large.");
};
