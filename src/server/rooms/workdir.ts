import { mkdir, readdir, rm, rmdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { dirName, isDiagramPath } from "../../shared/doc.js";
import { drawioForTypst } from "../typst/diagram.js";

export type DiskFile =
  { kind: "text"; text: string } | { kind: "blob"; hash: string } | { kind: "folder" };

/** The project's files on disk, for the Typst tools. A copy: the database has the originals. */
export class Workdir {
  private readonly written = new Map<string, string>();
  /** Goes up whenever something on the disk is written or removed. */
  changes = 0;
  private queue: Promise<void> = Promise.resolve();

  constructor(
    readonly root: string,
    private readonly loadBlob: (hash: string) => Promise<Uint8Array | null>,
  ) {}

  has(path: string) {
    return this.written.has(path);
  }

  /** Resolves once the disk matches `files`. Calls run one after another. */
  sync(files: Map<string, DiskFile>): Promise<void> {
    const run = this.queue.catch(() => {}).then(() => this.apply(files));
    this.queue = run;
    return run;
  }

  private async apply(files: Map<string, DiskFile>) {
    await mkdir(this.root, { recursive: true });
    for (const rel of [...this.written.keys()].sort().reverse()) {
      if (files.has(rel) && files.get(rel)?.kind === this.kindOf(rel)) continue;
      const full = path.join(this.root, rel);
      // Only if empty: files below may have entries of their own.
      if (this.kindOf(rel) === "folder") await rmdir(full).catch(() => {});
      else {
        await rm(full, { force: true });
        await this.pruneEmpty(dirName(rel), files);
      }
      this.written.delete(rel);
      this.changes++;
    }
    for (const [rel, file] of files) {
      const stamp =
        file.kind === "text"
          ? `text:${file.text}`
          : file.kind === "blob"
            ? `blob:${file.hash}`
            : "folder:";
      if (this.written.get(rel) === stamp) continue;
      const full = path.join(this.root, rel);
      if (file.kind === "folder") await mkdir(full, { recursive: true });
      else {
        await mkdir(path.dirname(full), { recursive: true });
        if (file.kind === "text") await writeFile(full, file.text);
        else {
          const data = await this.loadBlob(file.hash);
          if (!data) continue;
          await writeFile(
            full,
            isDiagramPath(rel) ? drawioForTypst(new TextDecoder().decode(data)) : data,
          );
        }
      }
      this.written.set(rel, stamp);
      this.changes++;
    }
  }

  private kindOf(rel: string) {
    return this.written.get(rel)?.split(":", 1)[0];
  }

  private async pruneEmpty(dir: string, files: Map<string, DiskFile>) {
    for (let d = dir; d && files.get(d)?.kind !== "folder"; d = dirName(d)) {
      const full = path.join(this.root, d);
      const left = await readdir(full).catch(() => null);
      if (!left || left.length) return;
      await rmdir(full).catch(() => {});
    }
  }

  async remove() {
    await this.queue.catch(() => {});
    await rm(this.root, { recursive: true, force: true });
  }
}
