import {
  autocompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
  snippet,
  startCompletion,
} from "@codemirror/autocomplete";
import {
  HighlightStyle,
  StreamLanguage,
  type StreamParser,
  syntaxHighlighting,
} from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import type { DiagramSource } from "../../shared/diagrams";
import { indentation } from "../editor/language";
import { suggest } from "./suggest";
import type { Suggestion } from "./suggestion";

const colors = HighlightStyle.define([
  { tag: t.comment, color: "var(--code-comment)", fontStyle: "italic" },
  { tag: t.keyword, color: "var(--code-keyword)" },
  { tag: [t.number, t.atom], color: "var(--code-number)" },
  { tag: t.string, color: "var(--code-string)" },
  { tag: t.propertyName, color: "var(--code-function)" },
  { tag: t.operator, color: "var(--code-math)" },
]);

/** The first pattern that fits at the cursor gives the color. */
const parser = (comment: string, rules: [RegExp, string | null][]): StreamParser<unknown> => ({
  token(stream) {
    if (stream.eatSpace()) return null;
    for (const [pattern, color] of rules) if (stream.match(pattern)) return color;
    stream.next();
    return null;
  },
  languageData: { commentTokens: { line: comment } },
});
const STRING = /^"(?:\\.|[^"\\])*"?/;
const NAME = /^[\p{L}_][\p{L}\p{N}_]*/u;
const NUMBER = /^-?\d+(?:\.\d+)?\b/;

const LANGUAGES: Record<DiagramSource["id"], StreamParser<unknown>> = {
  mermaid: parser("%%", [
    [/^%%.*/, "comment"],
    [STRING, "string"],
    [/^\|[^|\n]*\|/, "string"],
    [
      /^(?:flowchart|graph|sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|gantt|pie|mindmap|timeline|gitGraph|journey|quadrantChart|xychart-beta|sankey-beta|block-beta|packet-beta|architecture-beta|requirementDiagram|kanban|radar-beta|treemap-beta|C4\w+|zenuml)\b/,
      "keyword",
    ],
    [
      /^(?:subgraph|end|direction|participant|actor|activate|deactivate|autonumber|loop|alt|else|opt|par|and|critical|break|rect|note|Note|over|class|classDef|style|linkStyle|namespace|state|title|section|dateFormat|axisFormat|excludes|commit|branch|checkout|merge|cherry-pick|columns|group|service|junction|x-axis|y-axis|quadrant-\d|bar|line|requirement|as)\b(?![^\s:;]*[([{])/,
      "keyword",
    ],
    [/^(?:LR|RL|TB|TD|BT)\b/, "atom"],
    [/^<<\w+>>/, "atom"],
    [/^\[\*\]/, "atom"],
    [/^[|}o]?[|}{o]?(?:--|\.\.)[|o][|{]/, "operator"],
    [/^(?:<\|--|--\|>|<\|\.\.|\.\.\|>)/, "operator"],
    [/^[<ox*]?(?:-{2,}|={2,}|-?\.+-|~{3}|\.\.|->)[-.=]*(?:>>|>|[ox)*](?=\s))?/, "operator"],
    [/^-[x)]/, "operator"],
    [NUMBER, "number"],
    [NAME, null],
  ]),
  graphviz: parser("//", [
    [/^\/\/.*|^\/\*.*?(?:\*\/|$)|^#.*/, "comment"],
    [STRING, "string"],
    [/^(?:strict|digraph|graph|subgraph|node|edge)\b/i, "keyword"],
    [/^[a-z_]+(?=\s*=)/i, "propertyName"],
    [/^-[->]/, "operator"],
    [NUMBER, "number"],
    [NAME, null],
  ]),
  d2: parser("#", [
    [/^#.*/, "comment"],
    [STRING, "string"],
    [/^(?:<->|<-+|-+>|--+)/, "operator"],
    [
      /^(?:style|shape|label|direction|near|width|height|grid-(?:rows|columns|gap)|classes|class|constraint|tooltip|link|vars|fill|stroke|stroke-width|stroke-dash|border-radius|opacity|font-size|font-color|fill-pattern|shadow|3d|multiple|double-border|bold|italic|underline|animated|source-arrowhead|target-arrowhead)(?=\s*[:.])/,
      "propertyName",
    ],
    [/^(?:true|false|null)\b/, "atom"],
    [NUMBER, "number"],
    [NAME, null],
  ]),
  wavedrom: parser("//", [
    [/^\/\/.*/, "comment"],
    [/^["']?[a-z]\w*["']?(?=\s*:)/i, "propertyName"],
    [STRING, "string"],
    [/^'(?:\\.|[^'\\])*'?/, "string"],
    [/^(?:true|false|null)\b/, "atom"],
    [NUMBER, "number"],
    [NAME, null],
  ]),
};

/** CodeMirror's own way to mark the places: same name, same place. */
export function numbered(insert: string) {
  const places: string[] = [];
  return insert.replace(/#\{([^{}]*)\}/g, (_, name: string) => {
    let n = name ? places.indexOf(name) : -1;
    if (n < 0) n = places.push(name) - 1;
    return `\${${n + 1}:${name}}`;
  });
}

const toOption = (s: Suggestion, rank: number, after: number): Completion => ({
  label: s.label,
  ...(s.about ? { detail: s.about } : {}),
  // Keeps the order among equally good matches.
  boost: -Math.min(90, rank / 4),
  apply(view, completion, from, end) {
    const to = Math.min(end + after, view.state.doc.length);
    const insert = s.insert ?? s.label;
    if (insert.includes("#{")) snippet(numbered(insert))(view, completion, from, to);
    else
      view.dispatch({
        changes: { from, to, insert },
        selection: { anchor: from + insert.length },
        userEvent: "input.complete",
      });
    if (s.more) startCompletion(view);
  },
});

const completions =
  (id: DiagramSource["id"]) =>
  (ctx: CompletionContext): CompletionResult | null => {
    const found = suggest(id, ctx.state.doc.toString(), ctx.pos);
    if (!found) return null;
    const typed = ctx.state.sliceDoc(found.from, ctx.pos);
    if (!ctx.explicit) {
      if (!typed && !found.eager) return null;
      // Written out already. Enter should begin a new line now.
      if (found.items.some((s) => s.label === typed && (s.insert ?? typed) === typed)) return null;
    }
    // A single letter is a new name more often than the beginning of a known one.
    const items =
      typed.length === 1 && /\w/.test(typed) && !ctx.explicit
        ? found.items.filter((s) => s.about)
        : found.items;
    if (!items.length) return null;
    const after = (found.to ?? ctx.pos) - ctx.pos;
    return { from: found.from, options: items.map((s, i) => toOption(s, i, after)) };
  };

export const diagramLanguage = (id: DiagramSource["id"]): Extension => [
  StreamLanguage.define(LANGUAGES[id]),
  syntaxHighlighting(colors),
  indentation,
  autocompletion({
    override: [completions(id)],
    activateOnTypingDelay: 60,
    maxRenderedOptions: 60,
    icons: false,
  }),
  // An emptied file starts over, so it offers what one can start with.
  EditorView.updateListener.of((u) => {
    if (
      u.docChanged &&
      u.view.hasFocus &&
      !u.state.doc.toString().trim() &&
      u.transactions.some((tr) => tr.isUserEvent("delete"))
    )
      window.setTimeout(() => startCompletion(u.view));
  }),
];
