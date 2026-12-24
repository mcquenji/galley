import type { EditorState } from "@codemirror/state";
import { extension, isFontPath, isImagePath } from "../../shared/doc";
import { becomesPdf, graphicOf } from "../../shared/figures";
import { activeSource, bodyOf, group } from "../../shared/latex";
import type { Asset, Insertion } from "./insert";

/** LaTeX code that shows a file, and what the preamble needs for it. */
interface Usage {
  code: string;
  packages?: string[];
  /** Lines for the preamble, such as the one that names a bibliography. */
  preamble?: string[];
}

export interface LatexInsertion {
  spec: Insertion;
  packages: string[];
  preamble: string[];
}

/** Languages that the listings package knows, by the ending of a file. */
const LISTINGS: Record<string, string> = {
  py: "Python",
  java: "Java",
  c: "C",
  h: "C",
  cpp: "C++",
  hpp: "C++",
  sh: "bash",
  sql: "SQL",
  r: "R",
  m: "Matlab",
  hs: "Haskell",
  html: "HTML",
  xml: "XML",
  rb: "Ruby",
  pl: "Perl",
  f90: "Fortran",
  vhd: "VHDL",
  tex: "[LaTeX]TeX",
};

export const canInsertLatex = (path: string) =>
  !isFontPath(path) && !["cls", "bst", "bbx", "cbx"].includes(extension(path));

const withoutEnding = (path: string) => path.replace(/\.[^./]+$/, "");

/** `loaded`: the packages that the document has already. */
export function latexUsageOf({ path, text }: Asset, loaded: ReadonlySet<string>): Usage {
  const ending = extension(path);
  if (isImagePath(path) || ending === "pdf" || becomesPdf(path))
    return {
      // Figures in Typst have a size, with letters as large as they should be.
      code: `\\includegraphics${ending === "typ" ? "" : "[width=\\linewidth]"}{${graphicOf(path)}}`,
      packages: ["graphicx"],
    };
  if (ending === "tex") return { code: `\\input{${withoutEnding(path)}}` };
  if (ending === "sty") return { code: "", preamble: [`\\usepackage{${withoutEnding(path)}}`] };
  if (ending === "bib")
    return loaded.has("biblatex")
      ? { code: "\\printbibliography", preamble: [`\\addbibresource{${path}}`] }
      : { code: `\\bibliographystyle{plain}\n\\bibliography{${withoutEnding(path)}}` };
  if (ending === "csv") return { code: `\\csvautotabular{${path}}`, packages: ["csvsimple"] };
  if (ending === "tsv")
    return { code: `\\csvautotabular[separator=tab]{${path}}`, packages: ["csvsimple"] };
  const language = LISTINGS[ending];
  // The listings package stops at everything that is not ASCII.
  if (language && /^\p{ASCII}*$/u.test(text ?? ""))
    return { code: `\\lstinputlisting[language=${language}]{${path}}`, packages: ["listings"] };
  if (text !== undefined) return { code: `\\verbatiminput{${path}}`, packages: ["verbatim"] };
  return { code: path };
}

const TAKES_PATH =
  /\\(includegraphics|includesvg|includepdf|input|include|subfile|addbibresource|bibliography|lstinputlisting|verbatiminput|csvautotabular)\*?\s*(?:\[[^\]]*\]\s*)*$/;

/** The argument around a place, if a path belongs there. */
function pathAt(active: string, pos: number) {
  const open = active.lastIndexOf("{", pos - 1);
  if (open < 0 || active.slice(open, pos).includes("\n")) return null;
  const g = group(active, open);
  const command = TAKES_PATH.exec(active.slice(Math.max(0, open - 300), open))?.[1];
  return g && command && pos <= g.to ? { ...g, command } : null;
}

const done = (changes: Insertion["changes"], anchor: number): Insertion => ({
  changes,
  selection: { anchor },
  userEvent: "input.drop",
  scrollIntoView: true,
});

/** Puts files into a LaTeX document: on a line of their own, or as a path between braces. */
export function latexInsertion(
  state: EditorState,
  at: { from: number; to: number },
  assets: Asset[],
  loaded: ReadonlySet<string>,
): LatexInsertion | null {
  const usable = assets.filter((a) => canInsertLatex(a.path));
  const [first] = usable;
  if (!first || state.readOnly) return null;
  const source = state.doc.toString();
  const active = activeSource(source);
  const place = pathAt(active, at.from);
  if (place) {
    const name =
      place.command === "input" || place.command === "include" || place.command === "bibliography"
        ? withoutEnding(first.path)
        : graphicOf(first.path);
    const { from, to } = place;
    return {
      spec: done([{ from, to, insert: name }], from + name.length),
      packages: [],
      preamble: [],
    };
  }

  const uses = usable.map((a) => latexUsageOf(a, loaded));
  const needs = {
    packages: [...new Set(uses.flatMap((u) => u.packages ?? []))].filter((p) => !loaded.has(p)),
    preamble: uses.flatMap((u) => u.preamble ?? []),
  };
  const codes = uses.flatMap((u) => u.code.split("\n")).filter(Boolean);
  const body = bodyOf(source);
  if (!codes.length || !body) return { spec: done([], at.from), ...needs };
  // Nothing can be shown before the document begins, so there it goes to the end.
  const outside = at.from < body.from || at.from > body.to;
  const { from, to } = outside ? { from: body.to, to: body.to } : at;
  const before = state.sliceDoc(state.doc.lineAt(from).from, from);
  const after = state.sliceDoc(to, state.doc.lineAt(to).to);
  const indent = /^\s*/.exec(before)?.[0] ?? "";
  const lead = /[^\s{]\s*$/.test(before) ? `\n${indent}` : "";
  const code = `${lead}${codes.join(`\n${indent}`)}`;
  const tail = /^\s*[^\s}]/.test(after) ? `\n${indent}` : "";
  return {
    spec: done([{ from, to, insert: code + tail }], from + code.length),
    ...needs,
  };
}

/** Environments that hold paragraphs. What is dropped on others goes below them. */
const HOLDS_TEXT =
  /^(document|frame|abstract|multicols|columns?|(?:example|alert)?block|minipage|appendices|quotation|quote)\*?$/;
const HEADING =
  /^\s*\\(?:part|chapter|(?:sub)*section|paragraph|frametitle|maketitle|tableofcontents)\b/;
const ALONE = /^\s*\\(?:begin|end|includegraphics|input|include|bibliography|printbibliography)\b/;

/**
 * Where something can stand that was dropped on a paragraph, a heading or a
 * picture of the finished page: below it. Null in the preamble.
 */
export function belowLatex(text: string, pos: number): number | null {
  const active = activeSource(text);
  const body = bodyOf(text);
  if (!body || pos < body.from || pos > body.to) return null;
  // The outermost environment that is one thing on the page, such as a table.
  const open: { name: string; from: number }[] = [];
  let outer: { name: string; from: number } | null = null;
  for (const m of active.matchAll(/\\(begin|end)\s*\{([^{}]+)\}/g)) {
    const end = m.index + m[0].length;
    if (m[1] === "begin") open.push({ name: m[2] ?? "", from: m.index });
    else {
      const last = open.findLastIndex((e) => e.name === m[2]);
      const [e] = last < 0 ? [] : open.splice(last);
      if (e && e.from <= pos && pos <= end && !HOLDS_TEXT.test(e.name)) outer = { ...e, from: end };
    }
    if (m.index > pos && !open.some((e) => e.from <= pos)) break;
  }
  const lineEnd = (at: number) => {
    const n = text.indexOf("\n", at);
    return n < 0 ? text.length : n;
  };
  if (outer) return lineEnd(outer.from);
  let end = lineEnd(pos);
  const start = text.lastIndexOf("\n", pos - 1) + 1;
  const line = active.slice(start, end);
  if (HEADING.test(line) || ALONE.test(line)) return end;
  while (end < body.to) {
    const next = active.slice(end + 1, lineEnd(end + 1));
    if (!next.trim() || HEADING.test(next) || ALONE.test(next)) break;
    end = lineEnd(end + 1);
  }
  return Math.min(end, body.to);
}

/** Like `latexInsertion`, but as a paragraph of its own. */
export function latexInsertionBelow(
  state: EditorState,
  pos: number,
  assets: Asset[],
  loaded: ReadonlySet<string>,
): LatexInsertion | null {
  const text = state.doc.toString();
  const at = belowLatex(text, pos);
  if (at === null) return null;
  const usable = assets.filter((a) => canInsertLatex(a.path));
  const uses = usable.map((a) => latexUsageOf(a, loaded));
  const code = uses.map((u) => u.code).join("\n");
  if (!code || state.readOnly) return null;
  const insert = `\n\n${code}`;
  const tail = /^[ \t]*\n[ \t]*\S/.test(text.slice(at)) ? "\n" : "";
  return {
    spec: done([{ from: at, to: at, insert: insert + tail }], at + insert.length),
    packages: [...new Set(uses.flatMap((u) => u.packages ?? []))].filter((p) => !loaded.has(p)),
    preamble: uses.flatMap((u) => u.preamble ?? []),
  };
}

/** The lines that a main file still lacks. */
export const preambleLines = (
  main: string,
  { packages, preamble }: { packages: string[]; preamble: string[] },
) => [...packages.map((p) => `\\usepackage{${p}}`), ...preamble].filter((l) => !main.includes(l));
