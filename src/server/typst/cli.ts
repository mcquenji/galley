import { readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { UserError } from "../errors.js";
import {
  type Compiled,
  CompileError,
  type CompileOptions,
  type Engine,
  type ExportFormat,
  folderSize,
  MAX_OUTPUT,
  type Rendered,
  type Runner,
  TOO_LARGE,
  toolEnv,
} from "../tools/runner.js";

const TIMEOUT_MS = 60_000;
const MAX_COMPILE_MB = 4096;

/** Runs the Typst command line tool. */
export class TypstCli implements Engine {
  constructor(readonly runner: Runner) {}

  get paths() {
    return this.runner.paths;
  }
  tempDir() {
    return this.runner.tempDir();
  }

  /** Compiles to one file per page (PNG, SVG) or a single PDF, in page order. */
  compile(format: ExportFormat, o: CompileOptions): Promise<Compiled> {
    return this.runner.slot(async () => {
      const out = await this.tempDir();
      try {
        const target = path.join(out, format === "pdf" ? "out.pdf" : `{0p}.${format}`);
        const { code, stderr, stopped } = await this.runner.exec(
          path.resolve(this.paths.toolsDir, "typst"),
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
          {
            cwd: o.root,
            env: toolEnv(this.paths),
            maxMb: MAX_COMPILE_MB,
            timeoutMs: TIMEOUT_MS,
            out,
          },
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

  async render(
    format: ExportFormat,
    o: CompileOptions & { maxPictures?: number },
  ): Promise<Rendered> {
    // Only the PDF tells the title and the number of pages.
    const { files, warnings } = await this.compile("pdf", o);
    const pdf = files[0];
    if (!pdf) throw new CompileError("Typst produced no PDF.");
    const info = pdfInfo(pdf);
    checkPictures(format, info.pages, o.maxPictures);
    return {
      files: format === "pdf" ? files : (await this.compile(format, o)).files,
      warnings,
      errors: "",
      ...info,
    };
  }
}

/** Pictures are drawn one per page, so a long document would fill the disk. */
export function checkPictures(format: ExportFormat, pages: number | null, max = Infinity) {
  if (format !== "pdf" && (pages ?? 0) > max)
    throw new UserError(422, `Choose up to ${max} pages, such as "1-100".`);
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
