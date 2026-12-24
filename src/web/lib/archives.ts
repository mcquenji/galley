import { strFromU8, unzipSync, zipSync } from "fflate";
import {
  baseName,
  dirName,
  extension,
  guessMainOf,
  languageOf,
  resolvePath,
} from "../../shared/doc";
import { hasDocumentClass, referencesIn } from "../../shared/latex";

/** A project that was found in an archive. */
export interface Found {
  name: string;
  files: Record<string, Uint8Array<ArrayBuffer>>;
  main: string | null;
  /** The files that could be the main one. Empty if it is clear which one is. */
  choices: string[];
}

const LIMIT = 200 * 1024 * 1024;
export class UnreadableArchive extends Error {}

/**
 * The projects in an archive. A backup of one project holds its files. An archive
 * of everything holds a folder or another archive for each project.
 */
export function readProjects(name: string, data: Uint8Array): Found[] {
  let total = 0;
  const unzip = (data: Uint8Array) => {
    try {
      return unzipSync(data, {
        filter: (f) => {
          if (f.name.endsWith("/") || /(^|\/)(__MACOSX\/|\.git\/|\.DS_Store$)/.test(f.name))
            return false;
          total += f.originalSize;
          if (total > LIMIT)
            throw new UnreadableArchive("This archive holds more than 200 MB of files.");
          return true;
        },
      }) as Files;
    } catch (e) {
      throw e instanceof UnreadableArchive
        ? e
        : new UnreadableArchive("This is not a readable ZIP archive.");
    }
  };
  const read = (name: string, files: Files, depth: number): Found[] => {
    const paths = Object.keys(files);
    const texts = paths.filter((p) => languageOf(p));
    if (texts.some((p) => !p.includes("/") && isDocument(p, files)))
      return [project(name, files, texts)];

    const inside = new Map<string, Files>();
    for (const p of paths) {
      const i = p.indexOf("/");
      if (i < 0) continue;
      const folder = inside.get(p.slice(0, i)) ?? {};
      folder[p.slice(i + 1)] = files[p] as Uint8Array<ArrayBuffer>;
      inside.set(p.slice(0, i), folder);
    }
    // Files that use something outside of their folder show that the project is larger than it.
    if (texts.some((p) => reachesOut(p, files))) return [project(name, files, texts)];
    // A folder around everything says no more than the archive's name, unless it is one of many.
    const only = inside.size === 1 && paths.every((p) => p.includes("/"));
    const found = [...inside].flatMap(([folder, f]) => read(only ? name : folder, f, depth));
    if (depth < 3)
      for (const p of paths)
        if (!p.includes("/") && extension(p) === "zip")
          found.push(...read(title(p), unzip(files[p] as Uint8Array), depth + 1));
    return found;
  };
  return read(title(name), unzip(data), 0);
}
type Files = Record<string, Uint8Array<ArrayBuffer>>;

const textOf = (path: string, files: Files) => strFromU8(files[path] as Uint8Array);
/** Every Typst file can be one. In LaTeX, chapters are not. */
const isDocument = (path: string, files: Files) =>
  languageOf(path) === "typst" || hasDocumentClass(textOf(path, files));

/** Whether a file uses one that is not in the same top folder. */
const reachesOut = (path: string, files: Files) => {
  const text = textOf(path, files);
  const written =
    languageOf(path) === "latex"
      ? referencesIn(text).flatMap((r) => [r.path, `${r.path}.tex`, `${r.path}.pdf`])
      : [...text.matchAll(/"((?:\.\.?)?\/[^"\n]+)"/g)].map((m) => m[1] ?? "");
  return written.some((w) => {
    const target = resolvePath(dirName(path), w);
    return target && files[target] && target.split("/")[0] !== path.split("/")[0];
  });
};

/** The name of an archive, without what browsers add to a second download. */
const title = (path: string) =>
  baseName(path)
    .replace(/\.zip$/i, "")
    .replace(/ \(\d+\)$/, "")
    .trim() || "Imported project";

function project(name: string, files: Files, texts: string[]): Found {
  const main = guessMainOf(texts.map((p) => [p, textOf(p, files)]));
  const top = texts.filter(
    (p) => !p.includes("/") && languageOf(p) === languageOf(main ?? "") && isDocument(p, files),
  );
  return {
    name,
    files,
    main,
    choices: top.length < 2 || top.some((p) => /^main\.\w+$/.test(p)) ? [] : top,
  };
}

export const pack = (files: Files) =>
  new Blob([zipSync(files, { level: 1 }) as Uint8Array<ArrayBuffer>], { type: "application/zip" });
