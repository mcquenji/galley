import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { and, eq, sql } from "drizzle-orm";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import type { WebSocket } from "ws";
import * as awarenessProtocol from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";
import * as Y from "yjs";
import {
  extension,
  type FileEntry,
  filesMap,
  fileText,
  isFontPath,
  listFiles,
  mainFile,
} from "../../shared/doc.js";
import {
  AWARENESS,
  type CompletionItem,
  type Diagnostic,
  type RequestName,
  type Requests,
  type Role,
  type ServerEvent,
  SYNC,
} from "../../shared/protocol.js";
import type { Db } from "../db/index.js";
import { blob, project } from "../db/schema/index.js";
import type { Logger } from "../logger.js";
import type { TypstCli } from "../typst/cli.js";
import { toCompletions } from "./completions.js";
import {
  type LspDiagnostic,
  type LspRange,
  offsetToPosition,
  positionToOffset,
  Tinymist,
} from "./tinymist.js";
import { type DiskFile, Workdir } from "./workdir.js";

export interface RoomDeps {
  db: Db;
  log: Logger;
  typst: TypstCli;
  tinymistMaxMb: number;
}

export interface Connection {
  id: string;
  ws: WebSocket;
  userId: string;
  name: string;
  role: Role;
  /** Awareness ids this connection speaks for. */
  clients: Set<number>;
}

/** Marks changes made by the server on someone's behalf. */
export class Edit {
  constructor(readonly author: { userId: string | null; label: string }) {}
}
const FROM_DB = Symbol("db");

const SAVE_AFTER_MS = 1_000;
const SAVE_AT_LATEST_MS = 5_000;
const LSP_AFTER_MS = 25;
const DISK_AFTER_MS = 150;
const THUMBNAIL_AFTER_MS = 8_000;
const MAX_LSP_RESTARTS = 4;

/** One open project: the live document, everyone in it, and its language server. */
export class Room {
  readonly doc = new Y.Doc();
  readonly awareness = new awarenessProtocol.Awareness(this.doc);
  readonly connections = new Map<string, Connection>();
  readonly workdir: Workdir;
  private readonly log: Logger;

  private savedHash = "";
  private dirty = false;
  private dirtySince = 0;
  private editedBy: string | null = null;
  private authors = new Set<string>();
  private saveTimer: NodeJS.Timeout | undefined;
  private saving: Promise<void> = Promise.resolve();

  private lsp: Tinymist | null = null;
  private lspTimer: NodeJS.Timeout | undefined;
  private diskTimer: NodeJS.Timeout | undefined;
  private lspRestarts: number[] = [];
  private lspFonts = "";
  private previewMain = "";
  private starting: Promise<void> = Promise.resolve();
  preview: { port: number; key: string } | null = null;
  private previewState: ServerEvent & { event: "preview" } = {
    event: "preview",
    state: "starting",
    key: "",
  };
  private readonly diagnostics = new Map<string, LspDiagnostic[]>();
  private diagnosticsTimer: NodeJS.Timeout | undefined;
  /** Whose preview the next scroll is for, and who last clicked in one. */
  scrollTarget: { connection: string; until: number } | null = null;
  lastPreviewClick = "";

  private thumbnailTimer: NodeJS.Timeout | undefined;
  private closed = false;

  constructor(
    readonly id: string,
    public name: string,
    private readonly deps: RoomDeps,
  ) {
    this.log = deps.log.child({ project: id });
    this.awareness.setLocalState(null);
    this.workdir = new Workdir(
      path.resolve(deps.typst.paths.dataDir, "work", `${id}-${randomUUID().slice(0, 8)}`),
      (hash) => this.loadBlob(hash),
    );
    this.doc.on("update", (update: Uint8Array, origin: unknown) => this.onUpdate(update, origin));
    this.awareness.on(
      "update",
      (
        { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
        origin: unknown,
      ) => {
        const conn = origin as Connection | null;
        if (conn?.clients) {
          for (const id of added) conn.clients.add(id);
          for (const id of removed) conn.clients.delete(id);
        }
        const update = awarenessProtocol.encodeAwarenessUpdate(this.awareness, [
          ...added,
          ...updated,
          ...removed,
        ]);
        this.broadcast(frame(AWARENESS, (e) => encoding.writeVarUint8Array(e, update)));
      },
    );
  }

  // ── Storage ────────────────────────────────────────────────────────────

  load(state: Uint8Array) {
    Y.applyUpdate(this.doc, state, FROM_DB);
    this.savedHash = sha256(state);
  }

  async loadBlob(hash: string): Promise<Uint8Array | null> {
    const [row] = await this.deps.db
      .select({ data: blob.data })
      .from(blob)
      .where(and(eq(blob.projectId, this.id), eq(blob.hash, hash)));
    return row?.data ?? null;
  }

  private onUpdate(update: Uint8Array, origin: unknown) {
    this.broadcast(frame(SYNC, (e) => syncProtocol.writeUpdate(e, update)));
    this.scheduleTools();
    if (origin === FROM_DB) return;
    if (origin instanceof Edit) {
      this.editedBy = origin.author.userId ?? this.editedBy;
      this.authors.add(origin.author.label);
    } else if (origin && typeof origin === "object" && "userId" in origin) {
      const conn = origin as Connection;
      this.editedBy = conn.userId;
      this.authors.add(conn.name);
    }
    const now = Date.now();
    if (!this.dirty) this.dirtySince = now;
    this.dirty = true;
    clearTimeout(this.saveTimer);
    const wait = Math.min(SAVE_AFTER_MS, Math.max(0, this.dirtySince + SAVE_AT_LATEST_MS - now));
    this.saveTimer = setTimeout(() => void this.save().catch((err) => this.saveFailed(err)), wait);
    clearTimeout(this.thumbnailTimer);
    this.thumbnailTimer = setTimeout(() => void this.updateThumbnail(), THUMBNAIL_AFTER_MS);
  }

  private saveFailed(err: unknown) {
    this.log.error({ err }, "saving failed, trying again");
    if (!this.closed)
      this.saveTimer = setTimeout(() => void this.save().catch((e) => this.saveFailed(e)), 5_000);
  }

  /**
   * Writes the document to the database. During a deployment two servers can
   * have the same project open, so whatever the other one stored is merged in
   * and never overwritten.
   */
  save(): Promise<void> {
    const run = this.saving
      .catch(() => {})
      .then(async () => {
        if (!this.dirty) return;
        clearTimeout(this.saveTimer);
        this.dirty = false;
        const authors = [...this.authors];
        try {
          await this.deps.db.transaction(async (tx) => {
            const [row] = await tx
              .select({ state: project.state, pending: project.pendingAuthors })
              .from(project)
              .where(eq(project.id, this.id))
              .for("update");
            if (!row) return;
            if (sha256(row.state) !== this.savedHash) Y.applyUpdate(this.doc, row.state, FROM_DB);
            const state = Y.encodeStateAsUpdate(this.doc);
            await tx
              .update(project)
              .set({
                state,
                editedAt: sql`clock_timestamp()`,
                editedBy: this.editedBy,
                pendingAuthors: [...new Set([...row.pending, ...authors])],
              })
              .where(eq(project.id, this.id));
            this.savedHash = sha256(state);
          });
          for (const a of authors) this.authors.delete(a);
        } catch (e) {
          this.dirty = true;
          throw e;
        }
      });
    this.saving = run;
    return run;
  }

  // ── Files for the Typst tools ──────────────────────────────────────────

  private diskFiles(files = listFiles(this.doc)) {
    const out = new Map<string, DiskFile>();
    for (const f of files) {
      if (f.kind === "folder") out.set(f.path, { kind: "folder" });
      else if (f.kind === "blob") out.set(f.path, { kind: "blob", hash: f.hash ?? "" });
      else out.set(f.path, { kind: "text", text: fileText(this.doc, f.id)?.toString() ?? "" });
    }
    return out;
  }

  /** Brings the disk up to date and says what to compile. */
  async compileTarget() {
    const files = listFiles(this.doc);
    await this.workdir.sync(this.diskFiles(files));
    const main = mainFile(this.doc, files);
    return {
      main: main?.path ?? null,
      root: this.workdir.root,
      hasFonts: files.some((f) => isFontPath(f.path)),
    };
  }

  private scheduleTools() {
    if (!this.lsp) return;
    this.lspTimer ??= setTimeout(() => this.flushLsp(), LSP_AFTER_MS);
    this.diskTimer ??= setTimeout(() => {
      this.diskTimer = undefined;
      void this.syncDisk();
    }, DISK_AFTER_MS);
  }

  private async syncDisk() {
    const files = listFiles(this.doc);
    try {
      await this.workdir.sync(this.diskFiles(files));
    } catch (err) {
      this.log.error({ err }, "writing the working copy failed");
    }
    const fonts = files
      .filter((f) => isFontPath(f.path))
      .map((f) => `${f.path}:${f.hash}`)
      .join("\n");
    // Fonts are only read when the language server starts.
    if (this.lsp && fonts !== this.lspFonts) this.restartLanguageServer();
    else if (this.lsp && (mainFile(this.doc, files)?.path ?? "") !== this.previewMain)
      this.startPreview();
  }

  private flushLsp() {
    clearTimeout(this.lspTimer);
    this.lspTimer = undefined;
    const typ = new Map<string, string>();
    for (const f of listFiles(this.doc))
      if (f.kind === "text" && extension(f.path) === "typ")
        typ.set(f.path, fileText(this.doc, f.id)?.toString() ?? "");
    this.lsp?.syncOpen(typ);
  }

  // ── Language server and preview ────────────────────────────────────────

  startLanguageServer() {
    if (this.lsp || this.closed) return;
    this.starting = this.starting
      .catch(() => {})
      .then(async () => {
        if (this.lsp || this.closed) return;
        const files = listFiles(this.doc);
        await this.workdir.sync(this.diskFiles(files));
        this.lspFonts = files
          .filter((f) => isFontPath(f.path))
          .map((f) => `${f.path}:${f.hash}`)
          .join("\n");
        this.diagnostics.clear();
        const lsp = new Tinymist({
          root: this.workdir.root,
          hasFonts: this.lspFonts !== "",
          paths: this.deps.typst.paths,
          maxMb: this.deps.tinymistMaxMb,
          log: this.log,
          onDiagnostics: (rel, items) => this.setDiagnostics(rel, items),
          onShow: (rel, range) => this.showSource(rel, range),
          onExit: () => this.onLanguageServerExit(lsp),
        });
        this.lsp = lsp;
        this.previewMain = "";
        await lsp.ready;
        this.flushLsp();
        this.startPreview();
      });
    this.starting.catch((err) => this.log.error({ err }, "language server did not start"));
  }

  private onLanguageServerExit(lsp: Tinymist) {
    if (this.lsp !== lsp) return;
    this.lsp = null;
    this.preview = null;
    if (this.closed || !this.connections.size) return;
    const now = Date.now();
    this.lspRestarts = this.lspRestarts.filter((t) => now - t < 120_000);
    if (this.lspRestarts.length >= MAX_LSP_RESTARTS) {
      this.setPreview({ event: "preview", state: "failed", key: randomUUID() });
      return;
    }
    this.lspRestarts.push(now);
    this.setPreview({ event: "preview", state: "starting", key: randomUUID() });
    setTimeout(() => this.startLanguageServer(), 500 * 2 ** this.lspRestarts.length);
  }

  /** Also behind the "Restart preview" button. */
  restartLanguageServer() {
    const old = this.lsp;
    this.lsp = null;
    this.preview = null;
    old?.stop();
    this.lspRestarts = [];
    this.setPreview({ event: "preview", state: "starting", key: randomUUID() });
    this.startLanguageServer();
  }

  private startPreview() {
    const lsp = this.lsp;
    const main = mainFile(this.doc)?.path ?? "";
    this.previewMain = main;
    this.preview = null;
    if (!lsp || !main) {
      this.setPreview({ event: "preview", state: "none", key: randomUUID() });
      return;
    }
    const key = randomUUID();
    this.setPreview({ event: "preview", state: "starting", key });
    lsp.startPreview(main).then(
      (port) => {
        if (this.lsp !== lsp || this.previewMain !== main) return;
        this.preview = { port, key };
        this.setPreview({ event: "preview", state: "ready", key });
      },
      (err) => {
        this.log.warn({ err }, "preview did not start");
        if (this.lsp === lsp && this.previewMain === main)
          this.setPreview({ event: "preview", state: "failed", key });
      },
    );
  }

  private setPreview(state: ServerEvent & { event: "preview" }) {
    this.previewState = state;
    this.sendAll(state);
  }

  private setDiagnostics(rel: string, items: LspDiagnostic[]) {
    if (items.length) this.diagnostics.set(rel, items);
    else this.diagnostics.delete(rel);
    this.diagnosticsTimer ??= setTimeout(() => {
      this.diagnosticsTimer = undefined;
      this.sendAll({ event: "diagnostics", items: this.currentDiagnostics() });
    }, 40);
  }

  currentDiagnostics(): Diagnostic[] {
    const ids = new Map(listFiles(this.doc).map((f) => [f.path, f.id]));
    const seen = new Set<string>();
    const out: Diagnostic[] = [];
    for (const [rel, items] of this.diagnostics)
      for (const d of items) {
        // The editor and the preview both compile, and both report.
        const key = JSON.stringify([rel, d.range, d.message]);
        if (seen.has(key) || out.length >= 200) continue;
        seen.add(key);
        out.push({
          fileId: ids.get(rel) ?? null,
          path: rel,
          severity: d.severity === 1 ? "error" : d.severity === 2 ? "warning" : "info",
          message: d.message,
          from: d.range.start,
          to: d.range.end,
        });
      }
    return out;
  }

  private showSource(rel: string, range: LspRange | null) {
    const conn = this.connections.get(this.lastPreviewClick);
    const file = listFiles(this.doc).find((f) => f.path === rel);
    if (conn && file && range) send(conn, { event: "goto", fileId: file.id, ...range.start });
  }

  private cursor(p: { fileId: string; pos: string }) {
    const file = listFiles(this.doc).find((f) => f.id === p.fileId);
    const text = file && fileText(this.doc, file.id);
    if (!file || !text) throw new Error("no such file");
    const at = Y.createAbsolutePositionFromRelativePosition(
      Y.decodeRelativePosition(Buffer.from(p.pos, "base64")),
      this.doc,
    );
    if (at?.type !== text) throw new Error("bad position");
    const content = text.toString();
    return { file, content, offset: at.index, position: offsetToPosition(content, at.index) };
  }

  private async request<N extends RequestName>(
    conn: Connection,
    name: N,
    params: Requests[N]["params"],
  ): Promise<unknown> {
    const lsp = this.lsp;
    if (!lsp) return null;
    await lsp.ready;
    if (this.lspTimer) this.flushLsp();
    if (name === "format") {
      const { fileId } = params as Requests["format"]["params"];
      const file = listFiles(this.doc).find((f) => f.id === fileId);
      const text = file && fileText(this.doc, file.id)?.toString();
      if (!file || text === undefined) return null;
      const edits = await lsp.request<{ range: LspRange; newText: string }[] | null>(
        "textDocument/formatting",
        { textDocument: { uri: lsp.uri(file.path) }, options: { tabSize: 2, insertSpaces: true } },
      );
      if (!edits?.length) return null;
      return { text: applyEdits(text, edits) };
    }
    const c = this.cursor(params as { fileId: string; pos: string });
    const at = { textDocument: { uri: lsp.uri(c.file.path) }, position: c.position };
    if (name === "complete") {
      const r = await lsp.request<unknown>("textDocument/completion", {
        ...at,
        context: { triggerKind: 1 },
      });
      return toCompletions(r, c.content, c.offset) satisfies CompletionItem[];
    }
    if (name === "hover") {
      const r = await lsp.request<{ contents: unknown } | null>("textDocument/hover", at);
      return r ? markdownOf(r.contents) : null;
    }
    if (name === "signature") {
      type Sig = {
        activeSignature?: number;
        activeParameter?: number;
        signatures: {
          label: string;
          documentation?: unknown;
          activeParameter?: number;
          parameters?: { label: string | [number, number] }[];
        }[];
      };
      const r = await lsp.request<Sig | null>("textDocument/signatureHelp", at);
      const sig = r?.signatures[r.activeSignature ?? 0];
      if (!r || !sig) return null;
      const label = sig.parameters?.[sig.activeParameter ?? r.activeParameter ?? -1]?.label;
      const start = typeof label === "string" ? sig.label.indexOf(label) : -1;
      return {
        label: sig.label,
        active: Array.isArray(label)
          ? label
          : typeof label === "string" && start >= 0
            ? [start, start + label.length]
            : null,
        doc: markdownOf(sig.documentation),
      };
    }
    if (name === "definition") {
      type Loc = {
        uri?: string;
        range?: LspRange;
        targetUri?: string;
        targetSelectionRange?: LspRange;
      };
      const r = await lsp.request<Loc | Loc[] | null>("textDocument/definition", at);
      const loc = Array.isArray(r) ? r[0] : r;
      const rel = loc && lsp.relative(loc.targetUri ?? loc.uri ?? "");
      const target = rel && listFiles(this.doc).find((f) => f.path === rel);
      const start = (loc?.targetSelectionRange ?? loc?.range)?.start;
      return target && start ? { fileId: target.id, ...start } : null;
    }
    if (name === "reveal") {
      this.scrollTarget = { connection: conn.id, until: Date.now() + 2_000 };
      await lsp.scrollPreview(c.file.path, c.position);
    }
    return null;
  }

  // ── People ─────────────────────────────────────────────────────────────

  join(conn: Connection) {
    this.connections.set(conn.id, conn);
    conn.ws.on("message", (data: Buffer, isBinary: boolean) => {
      try {
        if (isBinary) this.onFrame(conn, data);
        else void this.onRequest(conn, JSON.parse(data.toString()));
      } catch (err) {
        this.log.warn({ err }, "bad message");
        conn.ws.close(1003, "bad message");
      }
    });
    send(conn, { event: "hello", role: conn.role, connection: conn.id, name: this.name });
    conn.ws.send(frame(SYNC, (e) => syncProtocol.writeSyncStep1(e, this.doc)));
    const present = [...this.awareness.getStates().keys()];
    if (present.length)
      conn.ws.send(
        frame(AWARENESS, (e) =>
          encoding.writeVarUint8Array(
            e,
            awarenessProtocol.encodeAwarenessUpdate(this.awareness, present),
          ),
        ),
      );
    this.startLanguageServer();
    send(conn, this.previewState);
    send(conn, { event: "diagnostics", items: this.currentDiagnostics() });
  }

  leave(conn: Connection) {
    this.connections.delete(conn.id);
    awarenessProtocol.removeAwarenessStates(this.awareness, [...conn.clients], null);
  }

  private onFrame(conn: Connection, data: Uint8Array) {
    const decoder = decoding.createDecoder(data);
    const kind = decoding.readVarUint(decoder);
    if (kind === SYNC) {
      const type = decoding.readVarUint(decoder);
      if (type === syncProtocol.messageYjsSyncStep1) {
        conn.ws.send(frame(SYNC, (e) => syncProtocol.readSyncStep1(decoder, e, this.doc)));
      } else if (conn.role !== "viewer") {
        Y.applyUpdate(this.doc, decoding.readVarUint8Array(decoder), conn);
      }
    } else if (kind === AWARENESS) {
      awarenessProtocol.applyAwarenessUpdate(
        this.awareness,
        decoding.readVarUint8Array(decoder),
        conn,
      );
    }
  }

  private async onRequest(
    conn: Connection,
    m: { id: number; method: RequestName; params: Requests[RequestName]["params"] },
  ) {
    try {
      const result = await this.request(conn, m.method, m.params);
      conn.ws.send(JSON.stringify({ id: m.id, result }));
    } catch (err) {
      this.log.debug({ err, method: m.method }, "request failed");
      conn.ws.send(JSON.stringify({ id: m.id, error: (err as Error).message }));
    }
  }

  private broadcast(data: Uint8Array) {
    for (const c of this.connections.values()) if (c.ws.readyState === 1) c.ws.send(data);
  }
  sendAll(event: ServerEvent) {
    for (const c of this.connections.values()) send(c, event);
  }

  /** Closes the connections of people who lost access or whose role changed. */
  disconnect(match: (c: Connection) => boolean, reason: string) {
    for (const c of [...this.connections.values()])
      if (match(c)) {
        send(c, { event: "closed", reason });
        c.ws.close(4001, "access changed");
      }
  }

  // ── Thumbnail and title ────────────────────────────────────────────────

  async updateThumbnail() {
    clearTimeout(this.thumbnailTimer);
    this.thumbnailTimer = undefined;
    try {
      const { main, ...target } = await this.compileTarget();
      if (!main) return;
      const [page, { title }] = await Promise.all([
        this.deps.typst.compile("png", { ...target, main, pages: "1", ppi: 64 }),
        this.deps.typst.pdf({ ...target, main }),
      ]);
      const png = page.files[0];
      if (png)
        await this.deps.db
          .update(project)
          .set({ thumbnail: png, thumbnailAt: new Date(), title })
          .where(eq(project.id, this.id));
    } catch (err) {
      // Usually a document that does not compile right now. The old picture stays.
      this.log.debug({ err }, "no thumbnail");
    }
  }

  // ── The end ────────────────────────────────────────────────────────────

  stopLanguageServer() {
    this.lsp?.stop();
    this.lsp = null;
    this.preview = null;
    this.previewState = { event: "preview", state: "starting", key: "" };
    clearTimeout(this.lspTimer);
    this.lspTimer = undefined;
  }

  async close() {
    const wantsThumbnail = this.thumbnailTimer !== undefined;
    this.stopLanguageServer();
    clearTimeout(this.thumbnailTimer);
    await this.save();
    if (wantsThumbnail && !this.closed) await this.updateThumbnail();
    this.closed = true;
    clearTimeout(this.saveTimer);
    clearTimeout(this.diskTimer);
    clearTimeout(this.diagnosticsTimer);
    this.awareness.destroy();
    this.doc.destroy();
    await this.workdir.remove();
  }

  /** For the file tree, exports and agents. */
  files(): FileEntry[] {
    return listFiles(this.doc);
  }
  text(id: string) {
    return fileText(this.doc, id);
  }
  edit(author: Edit, fn: (files: Y.Map<Y.Map<unknown>>) => void) {
    this.doc.transact(() => fn(filesMap(this.doc)), author);
  }
}

const sha256 = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex");

function frame(kind: number, write: (e: encoding.Encoder) => void) {
  const e = encoding.createEncoder();
  encoding.writeVarUint(e, kind);
  write(e);
  return encoding.toUint8Array(e);
}
function send(c: Connection, event: ServerEvent) {
  if (c.ws.readyState === 1) c.ws.send(JSON.stringify(event));
}

function applyEdits(text: string, edits: { range: LspRange; newText: string }[]) {
  const flat = edits
    .map((e) => ({
      from: positionToOffset(text, e.range.start),
      to: positionToOffset(text, e.range.end),
      insert: e.newText,
    }))
    .sort((a, b) => b.from - a.from);
  let out = text;
  for (const e of flat) out = out.slice(0, e.from) + e.insert + out.slice(e.to);
  return out;
}

/** LSP markup in any of its shapes, as Markdown. */
export function markdownOf(c: unknown): string | null {
  if (!c) return null;
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.map(markdownOf).filter(Boolean).join("\n\n---\n\n") || null;
  const o = c as { value?: string; language?: string };
  if (typeof o.value !== "string") return null;
  return o.language ? `\`\`\`${o.language}\n${o.value}\n\`\`\`` : o.value;
}
