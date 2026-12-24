import { createHash, randomUUID } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { and, eq, sql } from "drizzle-orm";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import type { WebSocket } from "ws";
import * as awarenessProtocol from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";
import * as Y from "yjs";
import {
  cleanPath,
  type FileEntry,
  filesMap,
  fileText,
  isFontPath,
  type Language,
  languageOf,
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
import { UserError } from "../errors.js";
import { LivePreview } from "../latex/live.js";
import { findWord } from "../latex/synctex.js";
import type { Logger } from "../logger.js";
import type { Engines } from "../tools/engines.js";
import { CompileError } from "../tools/runner.js";
import { toCompletions } from "./completions.js";
import { Guard } from "./guard.js";
import {
  type LanguageServer,
  type LspDiagnostic,
  type LspRange,
  offsetToPosition,
  positionToOffset,
} from "./lsp.js";
import { Texlab } from "./texlab.js";
import { Tinymist } from "./tinymist.js";
import { type DiskFile, Workdir } from "./workdir.js";

export interface RoomDeps {
  db: Db;
  log: Logger;
  engines: Engines;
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
  /** Being closed: nothing more from it counts. */
  ended?: boolean;
  /** A viewer sent changes, which were not accepted. */
  ignored?: boolean;
  /** Something is being drawn for it. */
  drawing?: boolean;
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
/** A cursor and a name need far less. */
const MAX_AWARENESS = 8 * 1024;
const MAX_DRAW_SOURCE = 512 * 1024;
const MAX_DRAWING = 12 * 1024 * 1024;

/** One open project: the live document, everyone in it, and its language server. */
export class Room {
  readonly doc = new Y.Doc();
  readonly awareness = new awarenessProtocol.Awareness(this.doc);
  readonly connections = new Map<string, Connection>();
  readonly workdir: Workdir;
  private readonly log: Logger;
  private readonly guard = new Guard(this.doc);

  private savedHash = "";
  private dirty = false;
  private storing = false;
  private dirtySince = 0;
  private editedBy: string | null = null;
  private authors = new Set<string>();
  private saveTimer: NodeJS.Timeout | undefined;
  private saving: Promise<void> = Promise.resolve();

  /** What the tools below are for. Null while they are off. */
  private running: Language | null = null;
  private lsp: LanguageServer | null = null;
  private tinymist: Tinymist | null = null;
  private latex: LivePreview | null = null;
  /** The state of the disk that LaTeX was last asked to compile. */
  private compiled = -1;
  private lspTimer: NodeJS.Timeout | undefined;
  private diskTimer: NodeJS.Timeout | undefined;
  private lspRestarts: number[] = [];
  private lspFonts = "";
  private previewMain = "";
  private starting: Promise<void> = Promise.resolve();
  preview: { key: string; port: number | null } | null = null;
  private previewState: ServerEvent & { event: "preview" } = {
    event: "preview",
    state: "starting",
    key: "",
  };
  private buildState: ServerEvent & { event: "build" } = {
    event: "build",
    running: false,
    outdated: false,
  };
  private readonly diagnostics = new Map<string, LspDiagnostic[]>();
  private diagnosticsTimer: NodeJS.Timeout | undefined;
  /** Whose preview the next scroll is for, and who last clicked in one. */
  scrollTarget: { connection: string; until: number } | null = null;
  lastPreviewClick = "";

  private thumbnailTimer: NodeJS.Timeout | undefined;
  private closed = false;
  /** The server is stopping, so nothing may change any more. */
  private frozen = false;

  constructor(
    readonly id: string,
    public name: string,
    private readonly deps: RoomDeps,
  ) {
    this.log = deps.log.child({ project: id });
    this.awareness.setLocalState(null);
    this.workdir = new Workdir(
      path.resolve(deps.engines.paths.dataDir, "work", `${id}-${randomUUID().slice(0, 8)}`),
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
    const fromBrowser = !!origin && typeof origin === "object" && "ws" in origin;
    if (!fromBrowser) this.guard.follow(update);
    this.broadcast(frame(SYNC, (e) => syncProtocol.writeUpdate(e, update)));
    this.scheduleTools();
    if (origin === FROM_DB) return;
    if (origin instanceof Edit) {
      this.editedBy = origin.author.userId ?? this.editedBy;
      this.authors.add(origin.author.label);
    } else if (fromBrowser) {
      const conn = origin as Connection;
      this.editedBy = conn.userId;
      this.authors.add(conn.name);
    }
    const now = Date.now();
    if (!this.dirty) this.dirtySince = now;
    this.dirty = true;
    clearTimeout(this.saveTimer);
    const store = () => void this.save().catch((err) => this.saveFailed(err));
    // Browsers can send their text again after a crash, but not a new or moved file.
    if (origin instanceof Edit) store();
    else {
      const latest = Math.max(0, this.dirtySince + SAVE_AT_LATEST_MS - now);
      this.saveTimer = setTimeout(store, Math.min(SAVE_AFTER_MS, latest));
    }
    clearTimeout(this.thumbnailTimer);
    this.thumbnailTimer = setTimeout(() => void this.updateThumbnail(), THUMBNAIL_AFTER_MS);
  }

  private saveFailed(err: unknown) {
    this.log.error({ err }, "saving failed, trying again");
    clearTimeout(this.saveTimer);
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
        this.storing = true;
        const authors = this.authors;
        this.authors = new Set();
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
        } catch (e) {
          this.dirty = true;
          for (const a of authors) this.authors.add(a);
          throw e;
        } finally {
          this.storing = false;
        }
      });
    this.saving = run;
    return run;
  }

  // ── Files for the Typst tools ──────────────────────────────────────────

  diskFiles(files = listFiles(this.doc)) {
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
    if (!this.running) return;
    this.lspTimer ??= setTimeout(() => void this.updateLsp(), LSP_AFTER_MS);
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
    const main = mainFile(this.doc, files)?.path ?? "";
    if (!this.running) return;
    if (this.running !== languageFor(main)) this.restartLanguageServer();
    else if (this.latex) {
      if (main !== this.previewMain || this.workdir.changes !== this.compiled) this.compileLatex();
    }
    // Fonts are only read when the language server starts.
    else if (this.lsp && fonts !== this.lspFonts) this.restartLanguageServer();
    else if (this.lsp && main !== this.previewMain) this.startPreview();
  }

  /** New files are written first: a text that uses one would not compile without it. */
  private async updateLsp() {
    clearTimeout(this.lspTimer);
    this.lspTimer = undefined;
    if (listFiles(this.doc).some((f) => f.kind !== "folder" && !this.workdir.has(f.path)))
      await this.syncDisk();
    this.flushLsp();
  }

  private flushLsp() {
    clearTimeout(this.lspTimer);
    this.lspTimer = undefined;
    if (!this.lsp) return;
    const open = new Map<string, string>();
    for (const f of listFiles(this.doc))
      if (f.kind === "text" && this.isServed(f.path))
        open.set(f.path, fileText(this.doc, f.id)?.toString() ?? "");
    this.lsp.syncOpen(open);
  }

  /** Whether the language server knows about a file. */
  private isServed(path: string) {
    return this.running === "latex" ? Texlab.reads(path) : languageOf(path) === "typst";
  }

  // ── Language server and preview ────────────────────────────────────────

  startLanguageServer() {
    if (this.running || this.closed || this.frozen) return;
    let lsp: Tinymist | null = null;
    this.starting = this.starting
      .then(async () => {
        if (this.running || this.closed || this.frozen) return;
        const files = listFiles(this.doc);
        await this.workdir.sync(this.diskFiles(files));
        if (this.running || this.closed || this.frozen) return;
        this.running = languageFor(mainFile(this.doc, files)?.path);
        if (this.running === "latex") return this.startLatex();
        this.lspFonts = files
          .filter((f) => isFontPath(f.path))
          .map((f) => `${f.path}:${f.hash}`)
          .join("\n");
        this.diagnostics.clear();
        lsp = new Tinymist({
          root: this.workdir.root,
          hasFonts: this.lspFonts !== "",
          paths: this.deps.engines.paths,
          maxMb: this.deps.tinymistMaxMb,
          log: this.log,
          onDiagnostics: (rel, items) => this.setDiagnostics(rel, items),
          onShow: (rel, range) => this.showSource(rel, range),
          onExit: () => {
            if (this.lsp !== lsp) return;
            this.forgetTools();
            this.retryLanguageServer();
          },
        });
        this.lsp = lsp;
        this.tinymist = lsp;
        this.previewMain = "";
        await lsp.ready;
        if (this.lsp !== lsp) return;
        this.flushLsp();
        this.startPreview();
      })
      .catch((err) => {
        // It has exited, or was replaced, which has been taken care of.
        if (this.lsp !== lsp) return;
        this.log.error({ err }, "language server did not start");
        lsp?.stop();
        this.forgetTools();
        this.retryLanguageServer();
      });
  }

  private forgetTools() {
    this.running = null;
    this.lsp = null;
    this.tinymist = null;
  }

  /** Pages come from running LaTeX again and again. The language server is an extra. */
  private startLatex() {
    const { engines, tinymistMaxMb } = this.deps;
    this.diagnostics.clear();
    this.setDiagnostics("", []);
    this.previewMain = "";
    if (!engines.latex) {
      this.setPreview({ event: "preview", state: "unavailable", key: randomUUID() });
      return;
    }
    const key = randomUUID();
    const latex = new LivePreview({
      latex: engines.latex,
      root: this.workdir.root,
      out: `${this.workdir.root}-tex-${key.slice(0, 8)}`,
      log: this.log,
      onProblems: (problems) => {
        if (this.latex !== latex) return;
        this.diagnostics.clear();
        const at = (line: number, character: number) => ({ line, character });
        const files = new Map<string, LspDiagnostic[]>();
        for (const { path, line, message, severity } of problems)
          files.set(path, [
            ...(files.get(path) ?? []),
            // LaTeX only names the line.
            {
              range: { start: at(line, 0), end: at(line, 100_000) },
              severity: severity === "error" ? 1 : 2,
              message,
            },
          ]);
        for (const [path, items] of files) this.setDiagnostics(path, items);
        this.setDiagnostics("", []);
      },
      onState: ({ hasPages, running, outdated }) => {
        if (this.latex !== latex) return;
        this.buildState = { event: "build", running, outdated };
        this.sendAll(this.buildState);
        if (hasPages && !this.preview) this.preview = { key, port: null };
        const state = hasPages ? "ready" : running ? "starting" : "broken";
        // While it is being fixed, a broken document stays one.
        if (state === this.previewState.state && this.previewState.key === key) return;
        if (state === "starting" && this.previewState.state === "broken") return;
        this.setPreview({ event: "preview", state, key });
      },
      onSource: (connection, { path, line, word }) => {
        const file = listFiles(this.doc).find((f) => f.path === path);
        const text = file && fileText(this.doc, file.id)?.toString();
        if (text === undefined) return;
        this.lastPreviewClick = connection;
        const start = { line, character: findWord(text, line, word) };
        this.showSource(path, { start, end: start });
      },
    });
    this.latex = latex;
    this.compileLatex();
    if (Texlab.isInstalled(engines.paths)) this.startTexlab(tinymistMaxMb);
  }

  private startTexlab(maxMb: number) {
    const lsp = new Texlab({
      root: this.workdir.root,
      paths: this.deps.engines.paths,
      maxMb,
      log: this.log,
      onDiagnostics: () => {},
      onShow: () => {},
      onExit: () => {
        if (this.lsp !== lsp) return;
        this.lsp = null;
        const now = Date.now();
        this.lspRestarts = this.lspRestarts.filter((t) => now - t < 120_000);
        // The preview works without it.
        if (this.lspRestarts.length >= MAX_LSP_RESTARTS) return;
        this.lspRestarts.push(now);
        setTimeout(
          () => {
            if (this.latex && !this.lsp && !this.closed) this.startTexlab(maxMb);
          },
          500 * 2 ** this.lspRestarts.length,
        );
      },
    });
    this.lsp = lsp;
    lsp.ready.then(
      () => this.lsp === lsp && this.flushLsp(),
      (err) => {
        this.log.error({ err }, "texlab did not start");
        lsp.stop();
        if (this.lsp === lsp) this.lsp = null;
      },
    );
  }

  private compileLatex() {
    const files = listFiles(this.doc);
    const main = mainFile(this.doc, files)?.path ?? "";
    this.previewMain = main;
    this.compiled = this.workdir.changes;
    if (main) this.latex?.request({ main, hasFonts: files.some((f) => isFontPath(f.path)) });
  }

  private stopTools() {
    this.lsp?.stop();
    void this.latex?.stop().catch((err) => this.log.warn({ err }, "cleaning up LaTeX failed"));
    this.latex = null;
    this.preview = null;
    this.forgetTools();
  }

  /** Starts it again after a failure, a few times and with growing pauses. */
  private retryLanguageServer() {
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
    this.stopTools();
    this.lspRestarts = [];
    this.setPreview({ event: "preview", state: "starting", key: randomUUID() });
    this.startLanguageServer();
  }

  private startPreview() {
    const lsp = this.tinymist;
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
    for (const [source, items] of this.diagnostics)
      for (const d of items) {
        const rel = d.path ?? source;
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
    if (name === "sync") {
      if (conn.ignored) throw new Error("you can only view this project");
      return null;
    }
    if (name === "draw") return this.draw(conn, params as Requests["draw"]["params"]);
    const { fileId } = params as { fileId: string };
    const file = listFiles(this.doc).find((f) => f.id === fileId);
    const text = file && fileText(this.doc, file.id)?.toString();
    if (!file || text === undefined) return null;
    if (name === "format" && languageOf(file.path) === "latex") {
      const done = await this.deps.engines.latex?.format(text);
      return done ? { base: text, text: done } : null;
    }
    if (name === "reveal" && this.latex) {
      const c = this.cursor(params as { fileId: string; pos: string });
      await this.latex.reveal(conn.id, file.path, c.position.line);
      return null;
    }
    const lsp = this.lsp;
    // Such as a Typst figure in a LaTeX project.
    if (!lsp || !this.isServed(file.path)) return null;
    await lsp.ready;
    if (this.lspTimer) await this.updateLsp();
    if (name === "format") {
      const edits = await lsp.request<{ range: LspRange; newText: string }[] | null>(
        "textDocument/formatting",
        { textDocument: { uri: lsp.uri(file.path) }, options: { tabSize: 2, insertSpaces: true } },
      );
      if (!edits?.length) return null;
      return { base: text, text: applyEdits(text, edits) };
    }
    const c = this.cursor(params as { fileId: string; pos: string });
    const at = { textDocument: { uri: lsp.uri(c.file.path) }, position: c.position };
    if (name === "complete") {
      const r = await lsp.request<unknown>("textDocument/completion", {
        ...at,
        context: { triggerKind: 1 },
      });
      return toCompletions(
        r,
        c.content,
        c.offset,
        this.running === "latex" ? "latex" : "typst",
      ) satisfies CompletionItem[];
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
      await this.tinymist?.scrollPreview(c.file.path, c.position);
    }
    return null;
  }

  /** Someone's preview has connected. */
  showLatex(ws: WebSocket, connection: string) {
    if (this.latex) this.latex.attach(ws, connection);
    else ws.close(1013, "preview not ready");
  }

  /** Draws code that is not part of the project, but can use its files. */
  private async draw(
    conn: Connection,
    { folder, source }: Requests["draw"]["params"],
  ): Promise<Requests["draw"]["result"]> {
    if (conn.role === "viewer") throw new Error("you can only view this project");
    if (conn.drawing) throw new Error("one drawing at a time");
    if (typeof source !== "string" || source.length > MAX_DRAW_SOURCE)
      throw new Error("too much code");
    const dir = folder === "" ? "" : cleanPath(folder);
    if (dir === null) throw new Error("not a folder");
    const main = path.posix.join(dir, `.galley-${randomUUID()}.typ`);
    const file = path.join(this.workdir.root, main);
    conn.drawing = true;
    try {
      const { main: _, ...target } = await this.compileTarget();
      await writeFile(file, source, { flag: "wx" });
      const { files } = await this.deps.engines.typst.compile("svg", {
        ...target,
        main,
        pages: "1",
      });
      const svg = files[0];
      if (!svg) return { error: "Typst drew nothing." };
      if (svg.length > MAX_DRAWING) return { error: "This figure is too large to edit here." };
      return { svg: svg.toString("utf8") };
    } catch (e) {
      if (e instanceof CompileError) return { error: e.message };
      throw e;
    } finally {
      conn.drawing = false;
      await rm(file, { force: true });
    }
  }

  // ── People ─────────────────────────────────────────────────────────────

  join(conn: Connection) {
    this.connections.set(conn.id, conn);
    conn.ws.on("message", (data: Buffer, isBinary: boolean) => {
      if (conn.ended || this.frozen) return;
      const bad = (err: unknown) => {
        this.log.warn({ err }, "bad message");
        conn.ws.close(1003, "bad message");
      };
      try {
        if (isBinary) this.onFrame(conn, data);
        else this.onRequest(conn, JSON.parse(data.toString())).catch(bad);
      } catch (err) {
        bad(err);
      }
    });
    const latex = this.deps.engines.latex !== null;
    send(conn, { event: "hello", role: conn.role, connection: conn.id, name: this.name, latex });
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
    send(conn, this.buildState);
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
        return;
      }
      const update = decoding.readVarUint8Array(decoder);
      if (conn.role === "viewer") conn.ignored ||= this.guard.isNews(update);
      else {
        const problem = this.guard.refuse(update);
        if (problem) {
          this.log.warn({ problem, user: conn.userId }, "refused a change");
          this.end(
            conn,
            `The last change could not be accepted: ${problem}. Open the project again to continue.`,
          );
        } else Y.applyUpdate(this.doc, update, conn);
      }
    } else if (kind === AWARENESS) {
      const update = decoding.readVarUint8Array(decoder);
      if (update.length > MAX_AWARENESS) throw new Error("awareness update too large");
      awarenessProtocol.applyAwarenessUpdate(this.awareness, update, conn);
    }
  }

  private async onRequest(conn: Connection, raw: unknown) {
    const m = raw as { id: number; method: RequestName; params: Requests[RequestName]["params"] };
    if (typeof m !== "object" || m === null || typeof m.id !== "number" || !Number.isFinite(m.id))
      throw new Error("not a request");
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
    for (const c of [...this.connections.values()]) if (match(c)) this.end(c, reason);
  }
  private end(c: Connection, reason: string) {
    send(c, { event: "closed", reason });
    c.ended = true;
    c.ws.close(4001, "ended");
  }

  // ── Thumbnail and title ────────────────────────────────────────────────

  async updateThumbnail() {
    clearTimeout(this.thumbnailTimer);
    this.thumbnailTimer = undefined;
    try {
      const { main, ...target } = await this.compileTarget();
      if (!main) return;
      const live = await this.latex?.picture(64);
      const engine = this.deps.engines.of(main);
      const { files, title } =
        live ?? (await engine.render("png", { ...target, main, pages: "1", ppi: 64 }));
      const png = files[0];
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
    this.stopTools();
    this.previewState = { event: "preview", state: "starting", key: "" };
    clearTimeout(this.lspTimer);
    this.lspTimer = undefined;
  }

  /** The database does not have everything yet. */
  get unsaved() {
    return this.dirty || this.storing;
  }

  /** Everything that must be stored before the room may be given up. */
  async settle() {
    await this.save();
    if (this.thumbnailTimer) await this.updateThumbnail();
  }

  /** The server is stopping. Browsers keep what they send from here on, and send it again. */
  freeze() {
    this.frozen = true;
    this.stopLanguageServer();
    for (const c of this.connections.values()) c.ws.close(1012, "restarting");
  }

  /** Only after `settle`: what is not stored by now is lost. */
  async dispose() {
    this.closed = true;
    this.stopLanguageServer();
    clearTimeout(this.thumbnailTimer);
    clearTimeout(this.saveTimer);
    clearTimeout(this.diskTimer);
    clearTimeout(this.diagnosticsTimer);
    this.awareness.destroy();
    this.guard.destroy();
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
  /** `adds`: about how many bytes of text this brings in. */
  edit(author: Edit, fn: (files: Y.Map<Y.Map<unknown>>) => void, adds = 0) {
    if (this.frozen) throw new UserError(503, "Galley is restarting. Try again in a moment.");
    if (adds && !this.guard.hasRoom(adds))
      throw new UserError(413, "This project has reached the limit of 64 MB of text.");
    this.doc.transact(() => fn(filesMap(this.doc)), author);
  }
}

/** Without a main file, a new one is expected to be Typst. */
const languageFor = (main: string | undefined): Language => languageOf(main ?? "") ?? "typst";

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
