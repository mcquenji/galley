import { randomUUID } from "node:crypto";
import path from "node:path";
import { extension, isFontPath, mainFile } from "../../shared/doc.js";
import type { VersionDetail } from "../../shared/protocol.js";
import { UserError } from "../errors.js";
import type { Room } from "../rooms/room.js";
import { type DiskFile, Workdir } from "../rooms/workdir.js";
import type { Engines } from "../tools/engines.js";
import { CompileError, type ExportFormat } from "../tools/runner.js";
import { fileNameFrom } from "../typst/cli.js";
import { writeZip } from "./content.js";
import type { Versions } from "./versions.js";

export type Format = ExportFormat | "zip";
export const FORMATS: Format[] = ["pdf", "png", "svg", "zip"];

export interface Exported {
  name: string;
  type: string;
  data: Uint8Array;
  warnings: string;
}

/** Pictures are drawn one per page, so a long document would fill the disk. */
const MAX_PICTURES = 300;

/** What to say about a project without a file that can be compiled. */
export const NO_MAIN = "This project has no .typ or .tex file to compile.";

interface Target {
  root: string;
  main: string;
  hasFonts: boolean;
}

const TYPES = {
  pdf: "application/pdf",
  png: "image/png",
  svg: "image/svg+xml",
  zip: "application/zip",
};

/** Turns a project, or one of its versions, into a file named after the document's title. */
export class Exports {
  constructor(
    private readonly engines: Engines,
    private readonly versions: Versions,
  ) {}

  async run(
    room: Room,
    format: Format,
    o: {
      versionId?: string | undefined;
      pages?: string | undefined;
      ppi?: number | undefined;
    } = {},
  ): Promise<Exported> {
    const version = o.versionId ? await this.versions.get(room.id, o.versionId) : null;
    if (format === "zip") return this.source(room, version);
    if (o.pages && !/^\d+(-\d+)?(,\d+(-\d+)?)*$/.test(o.pages))
      throw new UserError(422, 'Write pages like "1-3,5".');
    return this.withTarget(room, version, async (target) => {
      try {
        const { files, title, warnings } = await this.engines.of(target.main).render(format, {
          ...target,
          ...(o.pages ? { pages: o.pages } : {}),
          ppi: o.ppi ?? 200,
          maxPictures: MAX_PICTURES,
        });
        const name = fileNameFrom(title ?? room.name);
        const only = files.length === 1 ? files[0] : undefined;
        if (only)
          return {
            name: `${name}.${format}`,
            type: TYPES[format],
            data: only,
            warnings,
          };
        const width = String(files.length).length;
        return {
          name: `${name}.zip`,
          type: TYPES.zip,
          data: writeZip(
            Object.fromEntries(
              files.map((f, i) => [`${name} ${String(i + 1).padStart(width, "0")}.${format}`, f]),
            ),
            format === "svg",
          ),
          warnings,
        };
      } catch (e) {
        if (e instanceof CompileError) throw new UserError(422, e.message);
        throw e;
      }
    });
  }

  /** For agents: errors as text, or what the document is. */
  check(t: Target) {
    return this.engines.of(t.main).render("pdf", t);
  }
  async pictures(t: Target, pages: string) {
    return (await this.engines.of(t.main).compile("png", { ...t, pages, ppi: 110 })).files;
  }

  /** Every file as it is, to keep or to continue elsewhere. */
  private async source(room: Room, version: VersionDetail | null): Promise<Exported> {
    const { main, files } = await this.capture(room, version);
    const out: Record<string, Uint8Array> = {};
    for (const [p, f] of files)
      if (f.kind === "folder") out[`${p}/`] = new Uint8Array();
      else if (f.kind === "text") out[p] = new TextEncoder().encode(f.text);
      else out[p] = (await room.loadBlob(f.hash)) ?? new Uint8Array();
    // A document that does not compile, or has no title, goes by the project's name.
    const made = main
      ? await this.compiled(room, main, files, (t) => this.check(t)).catch(() => null)
      : null;
    const title = made?.title;
    // Without these, a LaTeX document would only compile here. Files that people added stay.
    for (const [p, data] of made?.figures ?? []) out[p] ??= data;
    return {
      name: `${fileNameFrom(title ?? room.name)}.zip`,
      type: TYPES.zip,
      data: writeZip(out),
      warnings: "",
    };
  }

  private async withTarget<T>(
    room: Room,
    version: VersionDetail | null,
    fn: (t: Target) => Promise<T>,
  ): Promise<T> {
    if (!version) {
      const { main, ...t } = await room.compileTarget();
      if (!main) throw new UserError(422, NO_MAIN);
      return fn({ ...t, main });
    }
    const { main, files } = await this.capture(room, version);
    if (!main) throw new UserError(422, "This version has no document to compile.");
    return this.compiled(room, main, files, fn);
  }

  /** All files at one moment. */
  private async capture(room: Room, version: VersionDetail | null) {
    if (!version) return { main: mainFile(room.doc)?.path ?? null, files: room.diskFiles() };
    const { main, files } = version.manifest;
    const texts = await this.versions.contents(
      room.id,
      Object.values(files).flatMap((f) => (f.kind === "text" && f.hash ? [f.hash] : [])),
    );
    const utf8 = new TextDecoder("utf-8", { ignoreBOM: true });
    const out = new Map<string, DiskFile>();
    for (const [p, f] of Object.entries(files))
      if (f.kind === "folder") out.set(p, { kind: "folder" });
      else if (f.kind === "blob") out.set(p, { kind: "blob", hash: f.hash ?? "" });
      else out.set(p, { kind: "text", text: utf8.decode(texts.get(f.hash ?? "")) });
    return { main, files: out };
  }

  /** Runs `fn` on a copy of the files in a folder of their own. */
  private async compiled<T>(
    room: Room,
    main: string,
    files: Map<string, DiskFile>,
    fn: (t: Target) => Promise<T>,
  ): Promise<T> {
    const dir = new Workdir(
      path.resolve(this.engines.paths.dataDir, "tmp", `v-${randomUUID()}`),
      (hash) => room.loadBlob(hash),
    );
    try {
      await dir.sync(files);
      return await fn({ root: dir.root, main, hasFonts: [...files.keys()].some(isFontPath) });
    } finally {
      await dir.remove();
    }
  }
}

/** What a browser may show. Anything else is a download. */
export const inlineType = (p: string): string | null =>
  ({
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    svg: "image/svg+xml",
    pdf: "application/pdf",
  })[extension(p)] ?? null;
