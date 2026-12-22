import {
  autocompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
  snippet,
  startCompletion,
} from "@codemirror/autocomplete";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { type Extension, StateEffect, StateField } from "@codemirror/state";
import {
  EditorView,
  hoverTooltip,
  showTooltip,
  type Tooltip,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import {
  typst_lezer,
  typstLezerFoldService,
  typstLezerIndentService,
  typstLezerListKeymap,
  typstTags,
} from "codemirror-lang-typst/lezer";
import type { CompletionItem } from "../../shared/protocol";
import type { Session } from "../lib/session";
import { renderMarkdown } from "./markdown";

const colors = HighlightStyle.define([
  { tag: t.comment, color: "var(--code-comment)", fontStyle: "italic" },
  { tag: t.heading, fontWeight: "700" },
  { tag: t.strong, fontWeight: "700" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.monospace, color: "var(--code-string)" },
  { tag: t.keyword, color: "var(--code-keyword)" },
  { tag: [t.bool, t.null, t.number], color: "var(--code-number)" },
  { tag: t.string, color: "var(--code-string)" },
  { tag: t.function(t.variableName), color: "var(--code-function)" },
  { tag: typstTags.interpolated, color: "var(--code-function)" },
  { tag: [t.link, t.escape, t.labelName], color: "var(--code-math)" },
  { tag: typstTags.mathDelimiter, color: "var(--code-math)", fontWeight: "700" },
  { tag: typstTags.listMarker, color: "var(--code-keyword)", fontWeight: "700" },
  { tag: t.invalid, color: "var(--magenta)" },
]);

/** Syntax only. Completions and problems come from the language server. */
export const typstSyntax = (): Extension => [
  typst_lezer().language,
  syntaxHighlighting(colors),
  typstLezerFoldService,
  typstLezerIndentService,
  typstLezerListKeymap,
];

/** Language servers write `$1` and `${1:x}`, CodeMirror reads `${1}` and `${1:x}`. */
export function toSnippet(lsp: string) {
  let fields = 0;
  const template = lsp.replace(
    /\\([$}\\])|\$\{(\d+)(?::([^{}]*))?\}|\$(\d+)|([#$])\{/g,
    (all, escaped, n1, text, n2, literal) => {
      if (escaped) return escaped === "}" ? "\\}" : escaped;
      if (literal) return `${literal}\\{`;
      const n = n1 ?? n2;
      if (n === undefined) return all;
      fields++;
      // $0 is where the cursor ends up last.
      return `\${${n === "0" ? 99 : n}${text ? `:${text}` : ""}}`;
    },
  );
  return { template, fields };
}

const WORD = /[\p{L}\p{N}_-]+$/u;
const TRIGGERS = '#@."/:(,<';

function completions(session: Session, fileId: string) {
  return async (ctx: CompletionContext): Promise<CompletionResult | null> => {
    const before = ctx.state.sliceDoc(Math.max(0, ctx.pos - 60), ctx.pos);
    if (!ctx.explicit && !WORD.test(before) && !TRIGGERS.includes(before.slice(-1) || " "))
      return null;
    const items = await session
      .request("complete", session.position(fileId, ctx.pos))
      .catch(() => [] as CompletionItem[]);
    const first = items[0];
    if (!first || ctx.aborted) return null;
    const from = ctx.pos - first.before;
    return {
      from,
      validFor: /^[\p{L}\p{N}_-]*$/u,
      options: items.map((item, i) => toOption(item, first.before - item.before, i)),
    };
  };
}

function toOption(item: CompletionItem, shift: number, rank: number): Completion {
  return {
    label: item.filterText ?? item.label,
    displayLabel: item.label,
    // Keeps the server's order among equally good matches.
    boost: -Math.min(90, rank / 4),
    ...(item.detail ? { detail: item.detail } : {}),
    ...(item.documentation ? { info: () => renderMarkdown(item.documentation ?? "") } : {}),
    apply(view, completion, from, to) {
      const start = from + shift;
      const end = Math.min(view.state.doc.length, to + item.after);
      const s = item.snippet ? toSnippet(item.insert) : { template: "", fields: 0 };
      if (item.snippet) snippet(s.template)(view, completion, start, end);
      else
        view.dispatch({
          changes: { from: start, to: end, insert: item.insert },
          selection: { anchor: start + item.insert.length },
          userEvent: "input.complete",
        });
      if (item.retrigger) startCompletion(view);
    },
  };
}

const hover = (session: Session, fileId: string) =>
  hoverTooltip(async (view, pos) => {
    const text = await session.request("hover", session.position(fileId, pos)).catch(() => null);
    if (!text) return null;
    const word = view.state.wordAt(pos);
    return {
      pos: word?.from ?? pos,
      end: word?.to ?? pos,
      above: true,
      create: () => {
        const dom = document.createElement("div");
        dom.className = "max-h-72 overflow-y-auto px-3 py-2 text-[13px]";
        dom.append(renderMarkdown(text));
        return { dom };
      },
    };
  });

// ── The function call around the cursor ──────────────────────────────────

const setSignature = StateEffect.define<Tooltip | null>();
const signatureField = StateField.define<Tooltip | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setSignature)) return e.value;
    return value && tr.docChanged ? { ...value, pos: tr.changes.mapPos(value.pos) } : value;
  },
  provide: (f) => showTooltip.from(f),
});

const signatures = (session: Session, fileId: string) => [
  signatureField,
  ViewPlugin.fromClass(
    class {
      timer: number | undefined;
      constructor(readonly view: EditorView) {}
      update(u: ViewUpdate) {
        if (!u.docChanged && !u.selectionSet) return;
        const open = u.state.field(signatureField) !== null;
        const typed = u.transactions.some((tr) => tr.isUserEvent("input"));
        const pos = u.state.selection.main.head;
        const last = u.state.sliceDoc(Math.max(0, pos - 1), pos);
        if (!open && !(typed && (last === "(" || last === ","))) return;
        window.clearTimeout(this.timer);
        this.timer = window.setTimeout(() => void this.ask(), 120);
      }
      async ask() {
        const pos = this.view.state.selection.main.head;
        const s = await session
          .request("signature", session.position(fileId, pos))
          .catch(() => null);
        if (this.view.state.selection.main.head !== pos || !this.view.dom.isConnected) return;
        if (!s && !this.view.state.field(signatureField)) return;
        this.view.dispatch({
          effects: setSignature.of(
            s && {
              pos,
              above: true,
              create: () => {
                const dom = document.createElement("div");
                dom.className = "px-3 py-1.5 font-mono text-[12.5px] line-clamp-3";
                const [a, b] = s.active ?? [0, 0];
                dom.append(
                  s.label.slice(0, a),
                  Object.assign(document.createElement("strong"), {
                    textContent: s.label.slice(a, b),
                    className: "text-cyan",
                  }),
                  s.label.slice(b),
                );
                return { dom };
              },
            },
          ),
        });
      }
      destroy() {
        window.clearTimeout(this.timer);
      }
    },
  ),
  EditorView.domEventHandlers({
    keydown(e, view) {
      if (e.key !== "Escape" || !view.state.field(signatureField)) return false;
      view.dispatch({ effects: setSignature.of(null) });
      return false;
    },
    blur(_e, view) {
      if (view.state.field(signatureField))
        // Not during the update that may have caused the blur.
        queueMicrotask(() => view.dispatch({ effects: setSignature.of(null) }));
      return false;
    },
  }),
];

export const languageServer = (session: Session, fileId: string): Extension => [
  autocompletion({
    override: [completions(session, fileId)],
    activateOnTypingDelay: 60,
    maxRenderedOptions: 60,
    icons: false,
  }),
  hover(session, fileId),
  signatures(session, fileId),
];
