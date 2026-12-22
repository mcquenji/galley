import { randomUUID } from "node:crypto";
import path from "node:path";
import { extension, isFontPath } from "../../shared/doc.js";
import type { VersionDetail } from "../../shared/protocol.js";
import { UserError } from "../errors.js";
import type { Room } from "../rooms/room.js";
import { type DiskFile, Workdir } from "../rooms/workdir.js";
import { CompileError, type ExportFormat, fileNameFrom, type TypstCli } from "../typst/cli.js";
import { writeZip } from "./content.js";
import type { Projects } from "./service.js";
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

const TYPES = {
  pdf: "application/pdf",
  png: "image/png",
  svg: "image/svg+xml",
  zip: "application/zip",
};

/** Turns a project, or one of its versions, into a file named after the document's title. */
export class Exports {
  constructor(
    private readonly typst: TypstCli,
    private readonly projects: Projects,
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
      const opts = { ...target, ...(o.pages ? { pages: o.pages } : {}) };
      try {
        const pdf = await this.typst.pdf(opts);
        const name = fileNameFrom(pdf.title ?? room.name);
        if (format === "pdf")
          return { name: `${name}.pdf`, type: TYPES.pdf, data: pdf.pdf, warnings: pdf.warnings };
        if ((pdf.pages ?? 0) > MAX_PICTURES)
          throw new UserError(422, `Choose up to ${MAX_PICTURES} pages, such as "1-100".`);
        const { files } = await this.typst.compile(format, { ...opts, ppi: o.ppi ?? 200 });
        const only = files.length === 1 ? files[0] : undefined;
        if (only)
          return {
            name: `${name}.${format}`,
            type: TYPES[format],
            data: only,
            warnings: pdf.warnings,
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
          warnings: pdf.warnings,
        };
      } catch (e) {
        if (e instanceof CompileError) throw new UserError(422, e.message);
        throw e;
      }
    });
  }

  /** For agents: errors as text, or what the document is. */
  check(t: { root: string; main: string; hasFonts: boolean }) {
    return this.typst.pdf(t);
  }
  async pictures(t: { root: string; main: string; hasFonts: boolean }, pages: string) {
    return (await this.typst.compile("png", { ...t, pages, ppi: 110 })).files;
  }

  /** Every file as it is, to keep or to continue elsewhere. */
  private async source(room: Room, version: VersionDetail | null): Promise<Exported> {
    const out: Record<string, Uint8Array> = {};
    if (version) {
      const data = await this.versions.contents(
        room.id,
        Object.values(version.manifest.files).flatMap((f) => (f.hash ? [f.hash] : [])),
      );
      for (const [p, f] of Object.entries(version.manifest.files))
        out[f.kind === "folder" ? `${p}/` : p] = data.get(f.hash ?? "") ?? new Uint8Array();
    } else
      for (const f of room.files())
        out[f.kind === "folder" ? `${f.path}/` : f.path] =
          f.kind === "folder" ? new Uint8Array() : await this.projects.read(room, f);
    // A document that does not compile, or has no title, goes by the project's name.
    const title = await this.withTarget(
      room,
      version,
      async (t) => (await this.typst.pdf(t)).title,
    ).catch(() => null);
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
    fn: (t: { root: string; main: string; hasFonts: boolean }) => Promise<T>,
  ): Promise<T> {
    if (!version) {
      const { main, ...t } = await room.compileTarget();
      if (!main) throw new UserError(422, "This project has no .typ file to compile.");
      return fn({ ...t, main });
    }
    const { main, files } = version.manifest;
    if (!main) throw new UserError(422, "This version has no .typ file to compile.");
    const texts = await this.versions.contents(
      room.id,
      Object.values(files).flatMap((f) => (f.kind === "text" && f.hash ? [f.hash] : [])),
    );
    const dir = new Workdir(
      path.resolve(this.typst.paths.dataDir, "tmp", `v-${randomUUID()}`),
      (hash) => room.loadBlob(hash),
    );
    try {
      await dir.sync(
        new Map(
          Object.entries(files).map(([p, f]): [string, DiskFile] => [
            p,
            f.kind === "text"
              ? { kind: "text", text: new TextDecoder().decode(texts.get(f.hash ?? "")) }
              : f.kind === "blob"
                ? { kind: "blob", hash: f.hash ?? "" }
                : { kind: "folder" },
          ]),
        ),
      );
      return await fn({ root: dir.root, main, hasFonts: Object.keys(files).some(isFontPath) });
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
