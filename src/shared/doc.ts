import * as Y from "yjs";
import { hasDocumentClass } from "./latex.js";

/**
 * A project is one Yjs document:
 *   files: Map<id, { path, kind, text? , hash?, size? }>
 *   meta:  { main: id }
 * Folders are entries too, so empty ones survive.
 */
export type FileKind = "text" | "blob" | "folder";

export interface FileEntry {
  id: string;
  path: string;
  kind: FileKind;
  /** For uploads: where the content is stored. */
  hash?: string;
  size?: number;
}

export interface ManifestFile {
  kind: "text" | "blob" | "folder";
  hash?: string;
  size?: number;
}
export interface Manifest {
  main: string | null;
  files: Record<string, ManifestFile>;
}

export type YFile = Y.Map<unknown>;
export const filesMap = (doc: Y.Doc) => doc.getMap<YFile>("files");
export const metaMap = (doc: Y.Doc) => doc.getMap<unknown>("meta");

const TEXT_EXTENSIONS = new Set(
  "typ bib txt md csv tsv json yaml yml toml xml tex sty cls bst bbx cbx def clo ltx bbl cbor-diag hayagriva csl tmtheme sublime-syntax py js ts c h cpp java r sql hs rs go sh html css mmd mermaid dot gv d2 wavedrom puml plantuml json5".split(
    " ",
  ),
);

export const extension = (path: string) => {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot + 1).toLowerCase();
};
/** What a document can be written in. The main file decides for the whole project. */
export type Language = "typst" | "latex";
export const languageOf = (path: string): Language | null =>
  (({ typ: "typst", tex: "latex" }) as const)[extension(path)] ?? null;
export const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
export const dirName = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
export const isTextPath = (path: string) => TEXT_EXTENSIONS.has(extension(path));
export const isImagePath = (path: string) =>
  ["png", "jpg", "jpeg", "gif", "webp", "svg"].includes(extension(path));
export const isDiagramPath = (path: string) => /\.drawio\.svg$/i.test(path);
export const isFontPath = (path: string) => ["ttf", "otf", "ttc", "otc"].includes(extension(path));

/** The path in its canonical form, or null if it could leave the project folder. */
export function cleanPath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const path = raw
    .trim()
    .replace(/^\/+|\/+$/g, "")
    .normalize("NFC");
  if (!path || path.length > 300) return null;
  const parts = path.split("/");
  if (parts.length > 12) return null;
  for (const part of parts) {
    if (!part || part.length > 120 || part === "." || part === ".." || part !== part.trim())
      return null;
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are the point
    if (/[\\\u0000-\u001f\u007f:*?"<>|]/.test(part)) return null;
  }
  return path;
}

/** Follows a path as Typst does, from the folder of the file it is written in. */
export function resolvePath(dir: string, written: string): string | null {
  const out = written.startsWith("/") || !dir ? [] : dir.split("/");
  for (const part of written.split("/")) {
    if (!part || part === ".") continue;
    if (part !== "..") out.push(part);
    else if (out.pop() === undefined) return null;
  }
  return out.join("/");
}

/**
 * Every valid file, sorted by path. The document can be changed by any editor's
 * browser, so nothing in it is trusted: bad paths and duplicates are left out.
 */
export function listFiles(doc: Y.Doc): FileEntry[] {
  const seen = new Set<string>();
  const out: FileEntry[] = [];
  const ids = [...filesMap(doc).keys()].sort();
  for (const id of ids) {
    const f = filesMap(doc).get(id);
    if (!(f instanceof Y.Map)) continue;
    const path = cleanPath(f.get("path"));
    if (!path || path !== f.get("path") || seen.has(path.toLowerCase())) continue;
    const kind = f.get("kind");
    if (kind === "text" && f.get("text") instanceof Y.Text) out.push({ id, path, kind });
    else if (kind === "folder") out.push({ id, path, kind });
    else if (kind === "blob") {
      const hash = f.get("hash");
      const size = f.get("size");
      if (typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash)) continue;
      out.push({ id, path, kind, hash, size: typeof size === "number" ? size : 0 });
    } else continue;
    seen.add(path.toLowerCase());
  }
  // A file cannot also be a folder: whatever sits below a file is dropped.
  const files = new Set(out.filter((f) => f.kind !== "folder").map((f) => f.path));
  return out
    .filter((f) => {
      for (let d = dirName(f.path); d; d = dirName(d)) if (files.has(d)) return false;
      return true;
    })
    .sort((a, b) => a.path.localeCompare(b.path));
}

export const fileText = (doc: Y.Doc, id: string): Y.Text | null => {
  const t = filesMap(doc).get(id)?.get("text");
  return t instanceof Y.Text ? t : null;
};

/**
 * The file that is compiled: the chosen one, else main.typ, else the first .typ
 * file. Without any, the same for .tex files, where only one with a
 * `\\documentclass` can stand on its own.
 */
export function mainFile(doc: Y.Doc, files = listFiles(doc)): FileEntry | null {
  const texts = files.filter((f) => f.kind === "text" && languageOf(f.path));
  const chosen = texts.find((f) => f.id === metaMap(doc).get("main"));
  if (chosen) return chosen;
  const first = (list: FileEntry[], name: string) =>
    list.find((f) => f.path === name) ?? list.find((f) => !f.path.includes("/")) ?? list[0];
  const typ = first(
    texts.filter((f) => languageOf(f.path) === "typst"),
    "main.typ",
  );
  if (typ) return typ;
  const whole = texts.filter((f) => hasDocumentClass(fileText(doc, f.id)?.toString() ?? ""));
  return first(whole, "main.tex") ?? first(texts, "main.tex") ?? null;
}

/** Replaces only the part of a text that differs, so other people's cursors stay put. */
export function setText(text: Y.Text, next: string) {
  const d = singleDiff(text.toString(), next);
  if (!d) return;
  if (d.remove) text.delete(d.from, d.remove);
  if (d.insert) text.insert(d.from, d.insert);
}

/** How many bytes `setText` would insert. */
export const addedBytes = (text: Y.Text | null | undefined, next: string) =>
  new TextEncoder().encode(text ? singleDiff(text.toString(), next)?.insert : next).length;

/** The one region in which two texts differ. */
export function singleDiff(a: string, b: string) {
  if (a === b) return null;
  let from = 0;
  const max = Math.min(a.length, b.length);
  while (from < max && a.charCodeAt(from) === b.charCodeAt(from)) from++;
  // Never cut a surrogate pair in half.
  if (from > 0 && isHigh(a.charCodeAt(from - 1))) from--;
  let end = 0;
  while (end < max - from && a.charCodeAt(a.length - 1 - end) === b.charCodeAt(b.length - 1 - end))
    end++;
  if (end > 0 && isLow(a.charCodeAt(a.length - end))) end--;
  return { from, remove: a.length - end - from, insert: b.slice(from, b.length - end) };
}
const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff;

/** The file that the others belong to, as far as one can tell from the outside. */
export function guessMainOf(files: (readonly [path: string, text: string])[]): string | null {
  const typ = files.filter(([p]) => languageOf(p) === "typst");
  const latex = guessLatexMain(files);
  // A LaTeX document can have figures that are written in Typst.
  if (!typ.length || (latex && !dirName(latex) && typ.every(([p]) => dirName(p)))) return latex;
  const top = typ.filter(([p]) => !dirName(p));
  const main = (list: typeof typ) => list.find(([p]) => baseName(p) === "main.typ");
  const used = new Set(
    typ.flatMap(([, text]) =>
      [...text.matchAll(/\b(?:include|import)\s*\(?\s*"([^"@][^"]*)"/g)].map((m) =>
        baseName(m[1] ?? ""),
      ),
    ),
  );
  // Chapters and templates are used by another file.
  const free = top.filter(([p]) => !used.has(p));
  return (
    (main(top) ??
      free.find(([, text]) => /#set document|#show:|#import/.test(text)) ??
      free[0] ??
      top[0] ??
      main(typ) ??
      typ[0])?.[0] ?? null
  );
}

function guessLatexMain(files: (readonly [path: string, text: string])[]): string | null {
  const whole = files.filter(([p, text]) => languageOf(p) === "latex" && hasDocumentClass(text));
  // Chapters that can also be compiled alone name the main file.
  const free = whole.filter(
    ([, text]) => !/\\documentclass\s*(?:\[[^\]]*\])?\s*\{subfiles\}/.test(text),
  );
  const depth = (p: string) => p.split("/").length;
  const list = (free.length ? free : whole).toSorted(([a], [b]) => depth(a) - depth(b));
  return (list.find(([p]) => baseName(p) === "main.tex") ?? list[0])?.[0] ?? null;
}
