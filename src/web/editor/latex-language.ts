import {
  foldService,
  HighlightStyle,
  indentService,
  StreamLanguage,
  syntaxHighlighting,
} from "@codemirror/language";
import { stex } from "@codemirror/legacy-modes/mode/stex";
import { type EditorState, type Extension, Prec } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { headingsOf } from "../../shared/latex";
import { enter } from "./latex-edit";

const colors = HighlightStyle.define([
  { tag: t.comment, color: "var(--code-comment)", fontStyle: "italic" },
  { tag: t.tagName, color: "var(--code-function)" },
  { tag: t.keyword, color: "var(--code-math)", fontWeight: "700" },
  { tag: t.atom, color: "var(--code-number)" },
  { tag: t.number, color: "var(--code-number)" },
  { tag: t.string, color: "var(--code-string)" },
  { tag: t.standard(t.variableName), color: "var(--code-keyword)" },
  { tag: t.special(t.variableName), color: "var(--code-math)" },
]);

const language = StreamLanguage.define({
  ...stex,
  token(stream, state) {
    const style = stex.token(stream, state);
    // It loses count of the braces at empty lines, so what it calls an error often is none.
    return style === "error" ? null : style;
  },
  languageData: {
    commentTokens: { line: "%" },
    closeBrackets: { brackets: ["(", "[", "{", "$"] },
    indentOnInput: /^\s*(?:\\end\{|[}\]])$/,
  },
});

/** As deep as the line before, and one step deeper inside of an environment or bracket. */
export const latexIndentation = indentService.of((cx, pos) => {
  const line = cx.state.doc.lineAt(pos);
  const before =
    cx.simulatedBreak === null
      ? line.number > 1
        ? cx.state.doc.line(line.number - 1).text
        : ""
      : line.text.slice(0, Math.max(0, cx.simulatedBreak - line.from));
  const rest =
    cx.simulatedBreak === null ? line.text : line.text.slice(cx.simulatedBreak - line.from);
  const opens = /\\begin\s*\{(?!document\})[^}]*\}[^%]*$|[{[]\s*$/.test(before);
  const isClosed = /\\end\s*\{[^}]*\}\s*$/.test(before);
  const depth = cx.countColumn(before, before.search(/\S|$/)) + (opens && !isClosed ? cx.unit : 0);
  return /^\s*(?:\\end\s*\{(?!document\})|[}\]])/.test(rest) ? Math.max(0, depth - cx.unit) : depth;
});

/** Sections and environments, from the end of their first line. */
export function foldRange(state: EditorState, from: number, to: number) {
  const line = state.sliceDoc(from, to);
  const env = /\\begin\s*\{([^{}]+)\}/.exec(line)?.[1];
  if (env && env !== "document") {
    const text = state.sliceDoc(to);
    let depth = 1;
    for (const m of text.matchAll(/\\(begin|end)\s*\{([^{}]+)\}/g)) {
      if (m[2] !== env) continue;
      depth += m[1] === "begin" ? 1 : -1;
      if (depth) continue;
      const end = to + text.lastIndexOf("\n", m.index);
      return end > to ? { from: to, to: end } : null;
    }
    return null;
  }
  if (!/\\(?:part|chapter|(?:sub)*section|paragraph)\b/.test(line)) return null;
  const text = state.doc.toString();
  const headings = headingsOf(text);
  const at = headings.findIndex((h) => h.from >= from && h.from <= to);
  const own = headings[at];
  if (!own) return null;
  const next = headings.slice(at + 1).find((h) => h.level <= own.level)?.from;
  const last = text.indexOf("\\end{document}", to);
  const end = next ?? (last < 0 ? text.length : last);
  const until = from + text.slice(from, end).trimEnd().length;
  return until > to ? { from: to, to: until } : null;
}

/** Syntax only. Completions come from the language server, and problems from LaTeX itself. */
export const latexSyntax = (): Extension => [
  language,
  syntaxHighlighting(colors),
  foldService.of(foldRange),
  latexIndentation,
  Prec.high(
    keymap.of([
      {
        key: "Enter",
        run(view) {
          const spec = enter(view.state);
          if (spec) view.dispatch(spec);
          return spec !== null;
        },
      },
    ]),
  ),
];
