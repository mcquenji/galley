import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { singleDiff } from "../../shared/doc.js";
import type { Logger } from "../logger.js";
import { limited, type TypstPaths, toolEnv } from "../typst/cli.js";

export interface Position {
  line: number;
  character: number;
}
export interface LspRange {
  start: Position;
  end: Position;
}
export interface LspDiagnostic {
  range: LspRange;
  severity?: number;
  message: string;
  /** For errors in a package: the calls that led there, the innermost first. */
  relatedInformation?: { location: { uri: string; range: LspRange } }[];
  /** Where to show it, if not in the file it was reported for. */
  path?: string;
}

interface Message {
  id?: number | string;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { message: string };
}

export interface TinymistOptions {
  root: string;
  hasFonts: boolean;
  paths: TypstPaths;
  maxMb: number;
  log: Logger;
  /** `source` is a path in the project, or the address of a file outside of it. */
  onDiagnostics(source: string, items: LspDiagnostic[]): void;
  /** The preview asks to show a place in the source. */
  onShow(path: string, range: LspRange | null): void;
  onExit(): void;
}

const REQUEST_TIMEOUT_MS = 8_000;
const MAX_MESSAGE = 64 * 1024 * 1024;

export const offsetToPosition = (text: string, offset: number): Position => {
  const before = text.lastIndexOf("\n", offset - 1);
  let line = 0;
  for (let i = text.indexOf("\n"); i >= 0 && i < offset; i = text.indexOf("\n", i + 1)) line++;
  return { line, character: offset - before - 1 };
};
export const positionToOffset = (text: string, pos: Position): number => {
  let start = 0;
  for (let line = 0; line < pos.line; line++) {
    const next = text.indexOf("\n", start);
    if (next < 0) return text.length;
    start = next + 1;
  }
  const end = text.indexOf("\n", start);
  return Math.min(start + pos.character, end < 0 ? text.length : end);
};

/** One Tinymist language server for one project folder. */
export class Tinymist {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }
  >();
  private readonly open = new Map<string, { version: number; text: string }>();
  private buffer = Buffer.alloc(0);
  private nextId = 0;
  private previewTask = 0;
  private stopped = false;
  private readonly watchdog: NodeJS.Timeout;
  readonly ready: Promise<void>;

  constructor(private readonly o: TinymistOptions) {
    const tinymist = path.resolve(o.paths.toolsDir, "tinymist");
    // The hard limit is a net for sudden growth. The watchdog below stops slow growth earlier.
    this.child = spawn(...limited(tinymist, ["lsp"], o.maxMb * 1.5), {
      cwd: o.root,
      env: toolEnv(o.paths),
    });
    this.child.stdout.on("data", (d: Buffer) => {
      if (this.stopped) return;
      try {
        this.read(d);
      } catch (err) {
        o.log.error({ err }, "unreadable answer from tinymist, stopping it");
        this.child.kill("SIGKILL");
      }
    });
    // Tinymist logs every request here; keep the pipe empty.
    this.child.stderr.resume();
    this.child.stdin.on("error", () => {});
    const gone = (err?: Error) => {
      if (err) o.log.error({ err }, "tinymist failed");
      clearInterval(this.watchdog);
      for (const p of this.pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error("language server stopped"));
      }
      this.pending.clear();
      if (!this.stopped) {
        this.stopped = true;
        o.onExit();
      }
    };
    this.child.on("error", gone);
    this.child.on("exit", () => gone());
    this.watchdog = setInterval(() => void this.checkMemory(), 5_000).unref();
    this.ready = this.start();
    this.ready.catch(() => {});
  }

  private async start() {
    const uri = pathToFileURL(this.o.root).href;
    await this.request("initialize", {
      processId: process.pid,
      rootUri: uri,
      workspaceFolders: [{ uri, name: "project" }],
      capabilities: {
        textDocument: {
          completion: {
            contextSupport: true,
            completionItem: { snippetSupport: true, documentationFormat: ["markdown"] },
          },
          hover: { contentFormat: ["markdown"] },
          publishDiagnostics: {},
          signatureHelp: {
            signatureInformation: { parameterInformation: { labelOffsetSupport: true } },
          },
        },
        window: { showDocument: { support: true } },
      },
      initializationOptions: {
        exportPdf: "never",
        formatterMode: "typstyle",
        formatterPrintWidth: 100,
        semanticTokens: "disable",
        completion: { postfix: true },
        ...(this.o.hasFonts ? { fontPaths: [this.o.root] } : {}),
      },
    });
    this.notify("initialized", {});
  }

  private async checkMemory() {
    try {
      const status = await readFile(`/proc/${this.child.pid}/status`, "utf8");
      const kb = Number(/VmRSS:\s+(\d+)/.exec(status)?.[1] ?? 0);
      if (kb / 1024 > this.o.maxMb) {
        this.o.log.warn(
          { mb: Math.round(kb / 1024) },
          "tinymist uses too much memory, stopping it",
        );
        this.child.kill("SIGKILL");
      }
    } catch {}
  }

  private read(data: Buffer) {
    this.buffer = Buffer.concat([this.buffer, data]);
    for (;;) {
      const head = this.buffer.indexOf("\r\n\r\n");
      if (head < 0) return;
      const length = Number(
        /content-length: (\d+)/i.exec(this.buffer.toString("latin1", 0, head))?.[1],
      );
      if (!(length <= MAX_MESSAGE)) throw new Error(`message of ${length} bytes`);
      const end = head + 4 + length;
      if (this.buffer.length < end) return;
      const message = JSON.parse(this.buffer.toString("utf8", head + 4, end)) as Message;
      this.buffer = this.buffer.subarray(end);
      this.handle(message);
    }
  }

  private handle(m: Message) {
    if (m.method && m.id !== undefined) {
      if (m.method === "window/showDocument") {
        const p = m.params as { uri: string; selection?: LspRange };
        const rel = this.relative(p.uri);
        if (rel) this.o.onShow(rel, p.selection ?? null);
        this.write({ id: m.id, result: { success: true } });
      } else if (m.method === "workspace/configuration") {
        const items = (m.params as { items: unknown[] }).items;
        this.write({ id: m.id, result: items.map(() => null) });
      } else this.write({ id: m.id, result: null });
    } else if (m.method === "textDocument/publishDiagnostics") {
      const p = m.params as { uri: string; diagnostics: LspDiagnostic[] };
      const rel = this.relative(p.uri);
      if (rel) this.o.onDiagnostics(rel, p.diagnostics);
      else
        this.o.onDiagnostics(
          p.uri,
          p.diagnostics.map((d) => this.whereCalled(p.uri, d)),
        );
    } else if (typeof m.id === "number") {
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      clearTimeout(p.timer);
      if (m.error) p.reject(new Error(m.error.message));
      else p.resolve(m.result);
    }
  }

  /** Moves an error from inside a package to the line in the project that caused it. */
  private whereCalled(uri: string, d: LspDiagnostic): LspDiagnostic {
    for (const { location } of d.relatedInformation ?? []) {
      const path = this.relative(location.uri);
      if (path) return { ...d, path, range: location.range };
    }
    const [, space, name, version] = /\/packages\/([^/]+)\/([^/]+)\/([^/]+)\//.exec(uri) ?? [];
    return { ...d, path: name ? `@${space}/${name}:${version}` : "" };
  }

  /** The path inside the project, or null for packages and other files. */
  relative(uri: string): string | null {
    if (!uri.startsWith("file:")) return null;
    const rel = path.relative(this.o.root, fileURLToPath(uri));
    return rel.startsWith("..") || path.isAbsolute(rel) ? null : rel;
  }

  uri(rel: string) {
    return pathToFileURL(path.join(this.o.root, rel)).href;
  }

  private write(m: Message) {
    if (!this.child.stdin.writable) return;
    const body = JSON.stringify({ jsonrpc: "2.0", ...m });
    this.child.stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  }

  notify(method: string, params: unknown) {
    this.write({ method, params });
  }

  request<T>(method: string, params: unknown, timeoutMs = REQUEST_TIMEOUT_MS): Promise<T> {
    if (this.stopped) return Promise.reject(new Error("language server stopped"));
    const id = ++this.nextId;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.notify("$/cancelRequest", { id });
        reject(new Error(`${method} timed out`));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      this.write({ id, method, params });
    });
  }

  command<T>(command: string, args: unknown[]) {
    return this.request<T>("workspace/executeCommand", { command, arguments: args }, 20_000);
  }

  /** Brings the server's copies of all .typ files in line with `files`. */
  syncOpen(files: Map<string, string>) {
    for (const [rel] of this.open) {
      if (files.has(rel)) continue;
      this.open.delete(rel);
      this.notify("textDocument/didClose", { textDocument: { uri: this.uri(rel) } });
      this.o.onDiagnostics(rel, []);
    }
    for (const [rel, text] of files) {
      const known = this.open.get(rel);
      if (!known) {
        this.open.set(rel, { version: 1, text });
        this.notify("textDocument/didOpen", {
          textDocument: { uri: this.uri(rel), languageId: "typst", version: 1, text },
        });
        continue;
      }
      const d = singleDiff(known.text, text);
      if (!d) continue;
      const range = {
        start: offsetToPosition(known.text, d.from),
        end: offsetToPosition(known.text, d.from + d.remove),
      };
      known.version++;
      known.text = text;
      this.notify("textDocument/didChange", {
        textDocument: { uri: this.uri(rel), version: known.version },
        contentChanges: [{ range, text: d.insert }],
      });
    }
  }

  /** Starts the preview for a main file and returns its local port. */
  async startPreview(main: string) {
    const file = path.join(this.o.root, main);
    await this.command("tinymist.pinMain", [file]);
    if (this.previewTask)
      await this.command("tinymist.doKillPreview", [`p${this.previewTask}`]).catch(() => {});
    const task = `p${++this.previewTask}`;
    const r = await this.command<{ staticServerPort: number }>("tinymist.doStartPreview", [
      [
        "--task-id",
        task,
        "--data-plane-host",
        "127.0.0.1:0",
        "--control-plane-host",
        "127.0.0.1:0",
        "--partial-rendering",
        "true",
        "--invert-colors",
        "never",
        file,
      ],
    ]);
    return r.staticServerPort;
  }

  scrollPreview(rel: string, pos: Position) {
    return this.command("tinymist.scrollPreview", [
      `p${this.previewTask}`,
      { event: "panelScrollTo", filepath: path.join(this.o.root, rel), ...pos },
    ]);
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    this.child.kill("SIGTERM");
    const kill = setTimeout(() => this.child.kill("SIGKILL"), 2_000);
    this.child.on("exit", () => clearTimeout(kill));
  }
}
