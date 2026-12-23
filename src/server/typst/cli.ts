import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { UserError } from "../errors.js";

export interface TypstPaths {
  toolsDir: string;
  dataDir: string;
}

/** What the Typst tools get to see. The server's own environment holds secrets. */
export function toolEnv(paths: TypstPaths): NodeJS.ProcessEnv {
  return {
    PATH: "/usr/local/bin:/usr/bin:/bin",
    LANG: "C.UTF-8",
    HOME: path.join(paths.dataDir, "home"),
    XDG_CACHE_HOME: path.join(paths.dataDir, "cache"),
    XDG_DATA_HOME: path.join(paths.dataDir, "home"),
    XDG_CONFIG_HOME: path.join(paths.dataDir, "home"),
  };
}

/**
 * Starts a tool with hard limits from the kernel, so one document cannot take
 * the server's memory or disk. If memory gets tight anyway, the kernel ends
 * these processes before the server.
 */
export function limited(tool: string, args: string[], maxMb: number): [string, string[]] {
  const limits = [`--data=${maxMb * 1024 * 1024}`, `--fsize=${MAX_OUTPUT}`, "--core=0"];
  return ["choom", ["-n", "800", "--", "prlimit", ...limits, tool, ...args]];
}

export type ExportFormat = "pdf" | "png" | "svg";

export class CompileError extends Error {
  override name = "CompileError";
}

export interface CompileOptions {
  root: string;
  /** Relative to the root. */
  main: string;
  hasFonts: boolean;
  /** Page selection, such as "1" or "2-4". */
  pages?: string;
  ppi?: number;
}

const TIMEOUT_MS = 60_000;
const MAX_PARALLEL = 3;
const MAX_WAITING = 30;
const MAX_COMPILE_MB = 4096;
const MAX_OUTPUT = 512 * 1024 * 1024;

const TOO_LARGE = "The result is larger than 512 MB. Export fewer pages at a time.";

async function folderSize(dir: string) {
  const names = await readdir(dir).catch(() => []);
  const sizes = names.map((n) =>
    stat(path.join(dir, n)).then(
      (s) => s.size,
      () => 0,
    ),
  );
  return (await Promise.all(sizes)).reduce((a, b) => a + b, 0);
}

/** Runs the Typst command line tool, a few compilations at a time. */
export class TypstCli {
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(readonly paths: TypstPaths) {}

  async init() {
    for (const dir of ["home", "cache", "work", "tmp"])
      await mkdir(path.join(this.paths.dataDir, dir), { recursive: true });
  }

  tempDir() {
    return mkdtemp(path.join(this.paths.dataDir, "tmp", "t-"));
  }

  private async slot<T>(fn: () => Promise<T>): Promise<T> {
    if (this.waiting.length >= MAX_WAITING)
      throw new UserError(503, "Many documents are being compiled right now. Try again shortly.");
    if (this.running >= MAX_PARALLEL) await new Promise<void>((r) => this.waiting.push(r));
    this.running++;
    try {
      return await fn();
    } finally {
      this.running--;
      this.waiting.shift()?.();
    }
  }

  private exec(args: string[], cwd: string, out: string) {
    return new Promise<{ code: number | null; stderr: string; stopped: string }>(
      (resolve, reject) => {
        const typst = path.resolve(this.paths.toolsDir, "typst");
        const child = spawn(...limited(typst, args, MAX_COMPILE_MB), {
          cwd,
          env: toolEnv(this.paths),
          stdio: ["ignore", "ignore", "pipe"],
        });
        let stderr = "";
        let stopped = "";
        const stop = (why: string) => {
          stopped ||= why;
          child.kill("SIGKILL");
        };
        const timer = setTimeout(
          () => stop("Compiling took longer than a minute and was stopped."),
          TIMEOUT_MS,
        );
        const watch = setInterval(() => {
          void folderSize(out).then((n) => n > MAX_OUTPUT && stop(TOO_LARGE));
        }, 500);
        const done = () => {
          clearTimeout(timer);
          clearInterval(watch);
        };
        child.stderr.on("data", (d: Buffer) => {
          if (stderr.length < 64_000) stderr += d.toString();
        });
        child.on("error", (err) => {
          done();
          reject(err);
        });
        child.on("close", (code) => {
          done();
          resolve({ code, stderr, stopped });
        });
      },
    );
  }

  /** Compiles to one file per page (PNG, SVG) or a single PDF, in page order. */
  compile(format: ExportFormat, o: CompileOptions) {
    return this.slot(async () => {
      const out = await this.tempDir();
      try {
        const target = path.join(out, format === "pdf" ? "out.pdf" : `{0p}.${format}`);
        const { code, stderr, stopped } = await this.exec(
          [
            "compile",
            "--root",
            o.root,
            "--format",
            format,
            "--diagnostic-format",
            "short",
            ...(o.hasFonts ? ["--font-path", o.root] : []),
            ...(o.pages ? ["--pages", o.pages] : []),
            ...(o.ppi && format === "png" ? ["--ppi", String(o.ppi)] : []),
            "--",
            path.join(o.root, o.main),
            target,
          ],
          o.root,
          out,
        );
        const messages = stderr
          .replaceAll(`${o.root}/`, "")
          // The progress of downloading a package the first time it is used.
          .replace(/^(?:downloading @|\s*[\d.]+ [KMG]?i?B \/ ).*$\n?/gm, "")
          .trim();
        if (stopped) throw new CompileError(stopped);
        if (code !== 0)
          throw new CompileError(
            /memory allocation of \d+ bytes failed/.test(messages)
              ? "This document needs too much memory to compile."
              : messages || "Typst could not compile this document.",
          );
        const names = (await readdir(out)).sort();
        if ((await folderSize(out)) > MAX_OUTPUT) throw new CompileError(TOO_LARGE);
        const files = await Promise.all(names.map((n) => readFile(path.join(out, n))));
        return { files, warnings: messages };
      } finally {
        await rm(out, { recursive: true, force: true });
      }
    });
  }

  async pdf(o: CompileOptions) {
    const { files, warnings } = await this.compile("pdf", o);
    const pdf = files[0];
    if (!pdf) throw new CompileError("Typst produced no PDF.");
    return { pdf, warnings, ...pdfInfo(pdf) };
  }
}

/** The title set with `#set document(title: …)` and the page count, from the PDF's metadata. */
export function pdfInfo(pdf: Buffer): { title: string | null; pages: number | null } {
  const start = pdf.lastIndexOf("<x:xmpmeta");
  if (start < 0) return { title: null, pages: null };
  const xmp = pdf.subarray(start, start + 20_000).toString("utf8");
  const raw = /<dc:title>.*?<rdf:li[^>]*>(.*?)<\/rdf:li>/s.exec(xmp)?.[1];
  const title = raw ? unescapeXml(raw).replace(/\s+/g, " ").trim() : "";
  const pages = /<xmpTPg:NPages>(\d+)</.exec(xmp)?.[1];
  return { title: title || null, pages: pages ? Number(pages) : null };
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescapeXml = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e: string) => {
    if (e.startsWith("#x")) return String.fromCodePoint(Number.parseInt(e.slice(2), 16));
    if (e.startsWith("#")) return String.fromCodePoint(Number(e.slice(1)));
    return ENTITIES[e] ?? all;
  });

/** Turns a document title into a file name that every system accepts. */
export function fileNameFrom(title: string) {
  const name = title
    .normalize("NFC")
    .replace(/\s*[:|]\s+/g, " - ")
    .replace(/[/\\:|]/g, "-")
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are the point
    .replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e*?"<>]/g, "")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+|[.\s]+$/g, "");
  return [...name].slice(0, 120).join("").trim() || "document";
}

/** RFC 6266, with a plain fallback for old clients. */
export function contentDisposition(name: string, inline = false) {
  const ascii = name
    .normalize("NFKD")
    .replace(/[^\x20-\x7e]/g, "")
    .replace(/["\\]/g, "");
  const utf8 = encodeURIComponent(name).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16)}`,
  );
  return `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}
