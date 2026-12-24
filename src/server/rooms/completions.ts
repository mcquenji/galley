import type { Language } from "../../shared/doc.js";
import type { CompletionItem } from "../../shared/protocol.js";
import { type LspRange, positionToOffset } from "./lsp.js";

interface LspItem {
  label: string;
  kind?: number;
  detail?: string;
  labelDetails?: { detail?: string; description?: string };
  documentation?: string | { value: string };
  sortText?: string;
  filterText?: string;
  insertText?: string;
  insertTextFormat?: number;
  textEdit?: { newText: string; range?: LspRange; insert?: LspRange; replace?: LspRange };
  command?: { command: string };
}

const MAX_ITEMS = 300;

/** Tinymist's completions with edits relative to the cursor, so they survive typing. */
/** What LaTeX documents are mostly made of. TeXLab knows thousands of names and sorts by letters. */
const COMMON = new Map(
  `begin end section subsection subsubsection chapter paragraph textbf textit emph item label ref
  eqref cite includegraphics input include usepackage documentclass footnote caption centering frac
  sqrt sum int lim left right text mathbb mathrm mathcal mathbf infty partial cdot times leq geq
  neq approx rightarrow linewidth textwidth newcommand maketitle tableofcontents hline url href
  itemize enumerate description figure table tabular equation align center document abstract
  frame matrix pmatrix cases verbatim quote amsmath amssymb amsthm graphicx hyperref geometry babel
  xcolor booktabs tikz listings siunitx fontenc fontspec biblatex microtype cleveref subcaption`
    .split(/\s+/)
    .map((name, i) => [name, `!${String(i).padStart(3, "0")}`]),
);

export function toCompletions(
  result: unknown,
  text: string,
  offset: number,
  language: Language = "typst",
): CompletionItem[] {
  const items = Array.isArray(result)
    ? (result as LspItem[])
    : ((result as { items?: LspItem[] } | null)?.items ?? []);
  // Tinymist offers "table", "table.bracket" and "table.paren". People expect the call first.
  const called = new Set(
    items.flatMap((i) => (i.label.endsWith(".paren") ? [i.label.slice(0, -6)] : [])),
  );
  const order = (i: LspItem) => {
    if (language === "latex") return COMMON.get(i.label) ?? i.sortText ?? i.label;
    const [name = "", variant] = i.label.split(/\.(?=(?:paren|bracket)$)/);
    if (!called.has(name)) return i.sortText ?? i.label;
    const first = items.find((x) => x.label === name)?.sortText ?? i.sortText ?? i.label;
    return `${first}${variant === "paren" ? 0 : variant ? 1 : 2}`;
  };
  return items
    .map((i) => ({ ...i, sortText: order(i), ...callVariant(i) }))
    .toSorted((a, b) => a.sortText.localeCompare(b.sortText))
    .slice(0, MAX_ITEMS)
    .map((i) => {
      const range = i.textEdit?.range ?? i.textEdit?.insert;
      const from = range ? positionToOffset(text, range.start) : offset;
      const to = range ? positionToOffset(text, range.end) : offset;
      const docs = typeof i.documentation === "string" ? i.documentation : i.documentation?.value;
      // TeXLab sends pictures of symbols, which are too large. The symbol is in the detail, too.
      const doc = docs?.replace(/!\[[^\]]*\]\(data:[^)]*\)/g, "").trim();
      const detail = i.labelDetails?.description ?? i.detail;
      return {
        label: i.label,
        ...(i.kind ? { kind: i.kind } : {}),
        ...(detail ? { detail: detail.slice(0, 300) } : {}),
        ...(doc ? { documentation: doc.slice(0, 4_000) } : {}),
        ...(i.sortText ? { sortText: i.sortText } : {}),
        ...(i.filterText ? { filterText: i.filterText } : {}),
        insert: i.textEdit?.newText ?? i.insertText ?? i.label,
        snippet: i.insertTextFormat === 2,
        before: Math.max(0, offset - from),
        after: Math.max(0, to - offset),
        retrigger: Boolean(i.command?.command.includes("riggerSuggest")),
      };
    });
}

/** "table.paren" is shown as "table()" and found by typing "table". */
function callVariant(i: LspItem) {
  const m = /^(.+)\.(paren|bracket)$/.exec(i.label);
  if (!m?.[1] || !i.textEdit?.newText.startsWith(m[1])) return {};
  return { label: `${m[1]}${m[2] === "paren" ? "()" : "[]"}`, filterText: m[1] };
}
