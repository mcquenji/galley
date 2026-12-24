/** What Galley has to know about LaTeX source, on both sides. */

const VERBATIM = "verbatim|Verbatim|lstlisting|minted|comment|filecontents";
const blank = (s: string) => s.replace(/[^\n]/g, " ");

/** The source without comments and listings, which become spaces: places stay the same. */
export const activeSource = (text: string) =>
  text
    .replace(
      new RegExp(`(\\\\begin\\{(${VERBATIM})\\*?\\})([\\s\\S]*?)(?=\\\\end\\{\\2\\*?\\})`, "g"),
      (_, open: string, _name, body: string) => open + blank(body),
    )
    .replace(/\\verb\*?([^\sA-Za-z*])[^\n]*?\1/g, blank)
    .replace(/(?<=(?:^|[^\\])(?:\\\\)*)%[^\n]*/g, blank);

export const hasDocumentClass = (text: string) =>
  /\\document(?:class|style)\b/.test(text) &&
  /\\document(?:class|style)\b/.test(activeSource(text));

export type LatexProgram = "pdflatex" | "xelatex" | "lualatex";

/**
 * What to compile a main file with. A line such as `% !TEX program = xelatex`
 * decides, and otherwise what it needs: only two of them can use system fonts.
 */
export function programOf(text: string): LatexProgram {
  const said = /^\s*%\s*!\s*TEX\s+(?:TS-)?program\s*=\s*(\w+)/im.exec(text)?.[1]?.toLowerCase();
  if (said === "pdflatex" || said === "xelatex" || said === "lualatex") return said;
  const packages = packagesOf(text);
  const uses = (...names: string[]) => names.some((n) => packages.has(n));
  if (uses("luacode", "luatexja", "emoji") || /\\directlua\b/.test(activeSource(text)))
    return "lualatex";
  return uses("fontspec", "unicode-math", "polyglossia", "mathspec", "xeCJK")
    ? "xelatex"
    : "pdflatex";
}

/** The packages that a file loads by itself. */
export function packagesOf(text: string) {
  return new Set(
    [
      ...activeSource(text).matchAll(
        /\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g,
      ),
    ].flatMap((m) => (m[1] ?? "").split(",").map((p) => p.trim())),
  );
}

/** The text between the brace at `open` and the one that closes it. */
export function group(text: string, open: number): { from: number; to: number } | null {
  if (text[open] !== "{") return null;
  for (let i = open + 1, depth = 1; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return { from: open + 1, to: i };
  }
  return null;
}

/** A heading or title as people read it. */
export const plainText = (tex: string) =>
  tex
    .replace(/\\(?:label|footnote|thanks|index)\s*\{(?:[^{}]|\{[^{}]*\})*\}/g, "")
    .replace(/\\texorpdfstring\s*\{(?:[^{}]|\{[^{}]*\})*\}\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g, "$1")
    .replace(/\\(?:LaTeX|TeX)\b\s*(?:\{\})?/g, (m) => (m.includes("LaTeX") ? "LaTeX" : "TeX"))
    .replace(/\\\\(?:\[[^\]]*\])?|~|\\[,;: ]/g, " ")
    .replace(/\\([%&#_${}])/g, "$1")
    .replace(/\\[A-Za-z]+\*?\s*/g, "")
    .replace(/(^|[^\\])[{}$]/g, "$1")
    .replace(/[{}]/g, "")
    .replace(/---?/g, "–")
    .replace(/\s+/g, " ")
    .trim();

export function titleOf(text: string): string | null {
  const active = activeSource(text);
  const at = /\\title\s*(?:\[[^\]]*\])?\s*(?=\{)/.exec(active);
  const g = at && group(active, at.index + at[0].length);
  return (g && plainText(active.slice(g.from, g.to))) || null;
}

/** Text as LaTeX source that shows it. */
export const escapeLatex = (text: string) =>
  text.replace(/[\\{}$&#%_^~]/g, (c) =>
    c === "\\" ? "\\textbackslash{}" : c === "^" || c === "~" ? `\\${c}{}` : `\\${c}`,
  );

/** What a new document starts as. Unlike in Typst, an empty file would be a mistake. */
export const blankLatex = (title: string) => `\\documentclass[11pt,a4paper]{article}

\\title{${escapeLatex(title)}}
\\author{}
\\date{\\today}

\\begin{document}
\\maketitle

\\section{Introduction}

\\end{document}
`;

const LEVELS = ["part", "chapter", "section", "subsection", "subsubsection", "paragraph"];

/** The headings of a file. The highest one it has is level 1. */
export function headingsOf(text: string): { from: number; level: number; text: string }[] {
  const active = activeSource(text);
  const found = [];
  for (const m of active.matchAll(
    /\\(part|chapter|section|subsection|subsubsection|paragraph|frametitle)\*?\s*(?:\[[^\]]*\])?\s*(?=\{)/g,
  )) {
    const g = group(active, m.index + m[0].length);
    const title = g && plainText(active.slice(g.from, g.to));
    // A slide counts as part of the section it is in.
    const level = m[1] === "frametitle" ? 3 : LEVELS.indexOf(m[1] ?? "");
    if (title) found.push({ from: m.index, level, text: title });
  }
  const top = Math.min(...found.map((f) => f.level));
  return found.map((f) => ({ ...f, level: f.level - top + 1 }));
}

/** A path that is written in the source. */
export interface Reference {
  command: string;
  path: string;
  from: number;
  to: number;
}

/** Commands that take a path, and the endings that may be left out in it. */
const PATHS: Record<string, string[]> = {
  input: [".tex"],
  include: [".tex"],
  subfile: [".tex"],
  includeonly: [".tex"],
  includegraphics: [".pdf", ".png", ".jpg", ".jpeg"],
  includepdf: [".pdf"],
  addbibresource: [],
  bibliography: [".bib"],
  bibliographystyle: [".bst"],
  lstinputlisting: [],
  verbatiminput: [],
  usepackage: [".sty"],
  RequirePackage: [".sty"],
  documentclass: [".cls"],
  LoadClass: [".cls"],
  graphicspath: [],
};
/** These take several, with commas in between. */
const LISTS = new Set(["bibliography", "includeonly", "usepackage", "RequirePackage"]);

export const endingsOf = (command: string) => ["", ...(PATHS[command] ?? [])];

/** Every path in a file, without those that are put together by commands. */
export function referencesIn(text: string): Reference[] {
  const active = activeSource(text);
  const out: Reference[] = [];
  const add = (command: string, from: number, to: number) => {
    const raw = active.slice(from, to);
    const start = from + (raw.length - raw.trimStart().length);
    const path = raw.trim();
    if (path && !/[\\{}#$]/.test(path))
      out.push({ command, path, from: start, to: start + path.length });
  };
  const commands = Object.keys(PATHS).join("|");
  const all = new RegExp(
    `\\\\(${commands})\\*?\\s*(?:<[^>]*>)?\\s*(?:\\[[^\\]]*\\]\\s*)*(?=\\{)`,
    "g",
  );
  for (const m of active.matchAll(all)) {
    const command = m[1] ?? "";
    const g = group(active, m.index + m[0].length);
    if (!g) continue;
    if (command === "graphicspath") {
      for (const p of active.slice(g.from, g.to).matchAll(/\{([^{}]*)\}/g))
        add(command, g.from + p.index + 1, g.from + p.index + 1 + (p[1] ?? "").length);
    } else if (LISTS.has(command)) {
      let at = g.from;
      for (const part of active.slice(g.from, g.to).split(",")) {
        add(command, at, at + part.length);
        at += part.length + 1;
      }
    } else add(command, g.from, g.to);
  }
  return out;
}

/** Where the text begins and ends. A file without them is all text, as it is put into another. */
export function bodyOf(text: string): { from: number; to: number } | null {
  const active = activeSource(text);
  const begin = /\\begin\s*\{document\}/.exec(active);
  if (!begin)
    return /\\document(?:class|style)\b/.test(active) ? null : { from: 0, to: text.length };
  const from = begin.index + begin[0].length;
  const end = active.indexOf("\\end{document}", from);
  return { from, to: end < 0 ? text.length : end };
}

/** Where lines such as `\usepackage{…}` can be added to a main file. Null if it is not one. */
export function preambleEnd(text: string): number | null {
  const active = activeSource(text);
  const start = /\\document(?:class|style)\b/.exec(active)?.index;
  if (start === undefined) return null;
  const body = /\\begin\s*\{document\}/.exec(active)?.index ?? active.length;
  const head = active.slice(0, body);
  let last = start;
  for (const m of head.matchAll(/^[ \t]*\\(?:usepackage|RequirePackage|addbibresource)\b/gm))
    last = m.index + m[0].length;
  // Behind the arguments, which may take several lines.
  for (let i = last, depth = 0; i < body; i++) {
    if ("{[".includes(head[i] ?? "")) depth++;
    else if ("}]".includes(head[i] ?? "")) depth--;
    else if (head[i] === "\n" && depth <= 0 && i > last) return i;
  }
  return body;
}
