import { indentUnit } from "@codemirror/language";
import {
  type ChangeSpec,
  EditorSelection,
  type EditorState,
  type TransactionSpec,
} from "@codemirror/state";
import { activeSource, group } from "../../shared/latex";

const LISTS = ["itemize", "enumerate"];
const WITH_ITEMS = /^(itemize|enumerate|description|compactitem|compactenum|asparaenum)\*?$/;

/** `\begin{…}` with its arguments, at the end of a text. */
const OPENING = /\\begin\s*\{([^{}\n]+)\}\s*(?:\[[^\]\n]*\]|\{[^{}\n]*\})*$/;

/** Whether one more `\begin` than `\end` of an environment is open at a place. */
function isUnclosed(state: EditorState, name: string) {
  const source = activeSource(state.doc.toString());
  const count = (what: string) => source.split(`\\${what}{${name}}`).length;
  return count("begin") > count("end");
}

/**
 * What Enter does in a LaTeX source: it closes the environment that was just
 * begun, and goes on with the next item of a list. Null for a plain new line.
 */
export function enter(state: EditorState): TransactionSpec | null {
  const { main, ranges } = state.selection;
  if (state.readOnly || ranges.length > 1 || !main.empty) return null;
  const line = state.doc.lineAt(main.head);
  let before = line.text.slice(0, main.head - line.from);
  let after = line.text.slice(main.head - line.from);
  // Right behind the name, before the brace that was closed automatically.
  if (after.startsWith("}") && /\\begin\s*\{[^{}]+$/.test(before)) {
    before += "}";
    after = after.slice(1);
  }
  const at = line.from + before.length;
  const indent = /^\s*/.exec(line.text)?.[0] ?? "";
  const name = OPENING.exec(before)?.[1];
  if (name && !after.trim() && isUnclosed(state, name)) {
    const inner = `\n${indent}${name === "document" ? "" : state.facet(indentUnit)}${WITH_ITEMS.test(name) ? "\\item " : ""}`;
    return {
      changes: { from: at, to: line.to, insert: `${inner}\n${indent}\\end{${name}}` },
      selection: { anchor: at + inner.length },
      userEvent: "input",
      scrollIntoView: true,
    };
  }
  const item = /^(\s*)\\item\b(\s*\[[^\]]*\])?(.*)$/.exec(line.text);
  if (!item || after.trim()) return null;
  if (!item[2] && !item[3]?.trim())
    // An empty item ends the list, or at least the row of items.
    return {
      changes: { from: line.from, to: line.to, insert: "" },
      selection: { anchor: line.from },
      userEvent: "input",
    };
  const next = `\n${item[1]}\\item ${item[2] ? "[" : ""}`;
  return {
    changes: { from: main.head, to: line.to, insert: `${next}${item[2] ? "]" : ""}` },
    selection: { anchor: main.head + next.length },
    userEvent: "input",
    scrollIntoView: true,
  };
}
const selectedLines = (state: EditorState) => {
  const { from, to } = state.selection.main;
  const [a, b] = [state.doc.lineAt(from).number, state.doc.lineAt(to).number];
  return Array.from({ length: b - a + 1 }, (_, i) => state.doc.line(a + i));
};

/** Makes the line a heading, or turns the heading back into text. */
export function toggleHeading(state: EditorState): TransactionSpec | null {
  if (state.readOnly) return null;
  const line = state.doc.lineAt(state.selection.main.head);
  const m = /^(\s*)\\(?:chapter|(?:sub)*section)\*?\s*(?=\{)/.exec(line.text);
  const g = m && group(line.text, m[0].length);
  if (m && g) {
    const title = line.text.slice(g.from, g.to);
    const from = line.from + (m[1]?.length ?? 0);
    return {
      changes: { from, to: line.from + g.to + 1, insert: title },
      selection: { anchor: from + title.length },
      userEvent: "input",
    };
  }
  const text = line.text.trim();
  const from = line.from + line.text.length - line.text.trimStart().length;
  return {
    changes: { from, to: line.to, insert: `\\section{${text}}` },
    selection: { anchor: from + "\\section{".length + text.length },
    userEvent: "input",
    scrollIntoView: true,
  };
}

/** Makes the lines a list, or takes the list away again. */
export function toggleList(state: EditorState): TransactionSpec | null {
  if (state.readOnly) return null;
  const lines = selectedLines(state);
  const [first, last] = [lines[0], lines.at(-1)];
  if (!first || !last) return null;
  const marker = /^\s*\\item\b[ \t]*/;
  const filled = lines.filter((l) => l.text.trim());
  if (filled.length && filled.every((l) => marker.test(l.text))) {
    const changes: ChangeSpec[] = filled.map((l) => ({
      from: l.from,
      to: l.from + (marker.exec(l.text)?.[0].length ?? 0),
    }));
    const above = first.number > 1 ? state.doc.line(first.number - 1) : null;
    const below = last.number < state.doc.lines ? state.doc.line(last.number + 1) : null;
    const is = (what: string, text = "") =>
      LISTS.some((l) => text.trim().startsWith(`\\${what}{${l}}`));
    if (above && below && is("begin", above.text) && is("end", below.text))
      changes.push({ from: above.from, to: first.from }, { from: last.to, to: below.to });
    return { changes, userEvent: "input" };
  }
  const indent = /^\s*/.exec(first.text)?.[0] ?? "";
  const step = indent + state.facet(indentUnit);
  const items = lines
    .filter((l) => l.text.trim() || lines.length === 1)
    .map((l) => `${step}\\item ${l.text.trim()}`)
    .join("\n");
  const open = `${indent}\\begin{itemize}\n${items}`;
  return {
    changes: {
      from: first.from,
      to: last.to,
      insert: `${open}\n${indent}\\end{itemize}`,
    },
    selection: EditorSelection.cursor(first.from + open.length),
    userEvent: "input",
    scrollIntoView: true,
  };
}
