import { createHash, randomUUID } from "node:crypto";
import { zipSync } from "fflate";
import * as Y from "yjs";
import {
  baseName,
  cleanPath,
  filesMap,
  guessMainOf,
  isTextPath,
  metaMap,
} from "../../shared/doc.js";
import { UserError } from "../errors.js";
import { unzipLimited, ZipTooLarge } from "./unzip.js";

export const MAX_TEXT = 2 * 1024 * 1024;
export const MAX_FILE = 25 * 1024 * 1024;
export const MAX_PROJECT = 200 * 1024 * 1024;
export const MAX_FILES = 1_000;

export type Content =
  | { kind: "text"; text: string }
  | { kind: "blob"; data: Uint8Array }
  /** Already stored for the project. */
  | { kind: "ref"; hash: string; size: number }
  | { kind: "folder" };

export const hashOf = (data: Uint8Array | string) =>
  createHash("sha256").update(data).digest("hex");

/** Text if the name says so and the bytes are valid UTF-8, else a binary file. */
export function contentOf(path: string, data: Uint8Array): Content {
  if (isTextPath(path) && data.length <= MAX_TEXT) {
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(data);
      if (!text.includes("\0")) return { kind: "text", text: normalizeText(text) };
    } catch {}
  }
  return { kind: "blob", data };
}
export const normalizeText = (t: string) => t.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");

export function newEntry(path: string, c: Content) {
  const f = new Y.Map<unknown>();
  f.set("path", path);
  if (c.kind === "text") {
    f.set("kind", "text");
    f.set("text", new Y.Text(c.text));
  } else if (c.kind === "folder") f.set("kind", "folder");
  else {
    f.set("kind", "blob");
    f.set("hash", c.kind === "ref" ? c.hash : hashOf(c.data));
    f.set("size", c.kind === "ref" ? c.size : c.data.length);
  }
  return f;
}

/** A fresh project document from a set of files. */
export function buildState(files: Map<string, Content>, main?: string | null) {
  const doc = new Y.Doc();
  const blobs = new Map<string, Uint8Array>();
  doc.transact(() => {
    for (const [path, c] of files) {
      const id = randomUUID();
      filesMap(doc).set(id, newEntry(path, c));
      if (c.kind === "blob") blobs.set(hashOf(c.data), c.data);
      if (path === main) metaMap(doc).set("main", id);
    }
  });
  const state = Y.encodeStateAsUpdate(doc);
  doc.destroy();
  return { state, blobs };
}

/** What LaTeX leaves next to a document. It would be outdated, and is made again anyway. */
const BUILT =
  /(?:\.(?:aux|log|out|toc|lof|lot|lol|fls|fdb_latexmk|synctex\.gz|synctex|blg|bcf|run\.xml|nav|snm|vrb|idx|ilg|ind|xdv)|-blx\.bib)$/i;
const isBuildProduct = (path: string, all: ReadonlySet<string>) =>
  BUILT.test(path) && all.has(path.replace(BUILT, ".tex"));

/** Checks names and sizes, and drops the clutter that archives tend to contain. */
export function checkFiles(files: Iterable<[string, Uint8Array]>): Map<string, Content> {
  const out = new Map<string, Content>();
  const seen = new Set<string>();
  let total = 0;
  const all = [...files];
  const names = new Set(all.map(([p]) => p));
  for (const [raw, data] of all) {
    const name = baseName(raw);
    if (isBuildProduct(raw, names)) continue;
    if (raw.startsWith("__MACOSX/") || name === ".DS_Store" || raw.split("/").includes(".git"))
      continue;
    const path = cleanPath(raw);
    if (!path) throw new UserError(422, `"${raw.slice(0, 100)}" is not a valid file name.`);
    if (seen.has(path.toLowerCase())) continue;
    seen.add(path.toLowerCase());
    if (data.length > MAX_FILE) throw new UserError(413, `"${path}" is larger than 25 MB.`);
    total += data.length;
    if (total > MAX_PROJECT)
      throw new UserError(413, "These files are larger than 200 MB in total.");
    if (seen.size > MAX_FILES) throw new UserError(413, "A project can have up to 1000 files.");
    out.set(path, raw.endsWith("/") ? { kind: "folder" } : contentOf(path, data));
  }
  return out;
}

/** Unpacks an archive. A single folder around everything is removed, unless `asIs`. */
export async function readZip(data: Uint8Array, asIs = false): Promise<Map<string, Content>> {
  const entries = await unzipLimited(data, {
    entries: MAX_FILES * 2,
    file: MAX_FILE,
    total: MAX_PROJECT,
  }).catch((e) => {
    throw e instanceof ZipTooLarge
      ? new UserError(
          413,
          "This archive is too large: up to 200 MB, 1000 files, and 25 MB for a single file.",
        )
      : new UserError(422, "This file is not a readable ZIP archive.");
  });
  let list = entries.filter(([p]) => !p.startsWith("__MACOSX/"));
  const first = list[0]?.[0].split("/")[0];
  if (!asIs && first && list.every(([p]) => p.startsWith(`${first}/`)))
    list = list
      .map(([p, d]): [string, Uint8Array] => [p.slice(first.length + 1), d])
      .filter(([p]) => p);
  return checkFiles(list);
}

export const writeZip = (files: Record<string, Uint8Array>, compress = true) =>
  zipSync(files, { level: compress ? 6 : 0 });

/** The file to compile, for imports that do not name one. */
export const guessMain = (files: Map<string, Content>) =>
  guessMainOf([...files].flatMap(([p, c]) => (c.kind === "text" ? [[p, c.text] as const] : [])));
