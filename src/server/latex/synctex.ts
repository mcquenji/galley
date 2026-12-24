import path from "node:path";
import type { LatexCli } from "./cli.js";

/** A place on a page, in points from its top left corner. */
export interface PagePlace {
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

const MS = 5_000;

/** The file and line that a place on a page was written in. */
export async function sourceAt(
  latex: LatexCli,
  o: { pdf: string; root: string },
  at: { page: number; x: number; y: number },
): Promise<{ path: string; line: number } | null> {
  const dir = path.dirname(o.pdf);
  const { stdout } = await latex.sandboxed(
    "synctex",
    ["edit", "-o", `${at.page}:${at.x.toFixed(2)}:${at.y.toFixed(2)}:${o.pdf}`],
    { cwd: dir, read: [dir, o.root], timeoutMs: MS },
  );
  const input = /^Input:(.+)$/m.exec(stdout)?.[1];
  const line = Number(/^Line:(\d+)$/m.exec(stdout)?.[1]);
  if (!input || !line) return null;
  // Tables of contents and bibliographies are written by TeX, outside of the project.
  const rel = path.relative(o.root, path.resolve(o.root, input));
  return rel.startsWith("..") || path.isAbsolute(rel) ? null : { path: rel, line: line - 1 };
}

/** Where a line ended up. Null if it is on no page. */
export async function placeOf(
  latex: LatexCli,
  o: { pdf: string; root: string },
  file: string,
  line: number,
): Promise<PagePlace | null> {
  const dir = path.dirname(o.pdf);
  const { stdout } = await latex.sandboxed(
    "synctex",
    ["view", "-i", `${line + 1}:0:${path.join(o.root, file)}`, "-o", o.pdf],
    { cwd: dir, read: [dir, o.root], timeoutMs: MS },
  );
  const value = (name: string) =>
    Number(new RegExp(`^${name}:(-?[\\d.]+)$`, "m").exec(stdout)?.[1]);
  const [page, h, v, width, height] = ["Page", "h", "v", "W", "H"].map(value);
  if (!page || !Number.isFinite(h) || !Number.isFinite(v)) return null;
  const tall = height || 10;
  return { page, x: h ?? 0, y: (v ?? 0) - tall, width: width || 0, height: tall };
}

/**
 * SyncTeX only knows the line, which is often a whole paragraph. The word that
 * was clicked tells where in it, unless a command has written that word.
 */
export function findWord(text: string, line: number, word: string): number {
  if (word.length < 2) return 0;
  const lines = text.split("\n").slice(line, line + 1);
  const at = lines[0]?.search(
    new RegExp(
      `(?<![\\p{L}\\p{N}\\\\])${word.replace(/[^\p{L}\p{N}]/gu, "\\$&")}(?![\\p{L}\\p{N}])`,
      "u",
    ),
  );
  return Math.max(0, at ?? 0);
}
