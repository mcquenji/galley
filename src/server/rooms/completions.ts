import type { CompletionItem } from "../../shared/protocol.js";
import { type LspRange, positionToOffset } from "./tinymist.js";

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
export function toCompletions(result: unknown, text: string, offset: number): CompletionItem[] {
  const items = Array.isArray(result)
    ? (result as LspItem[])
    : ((result as { items?: LspItem[] } | null)?.items ?? []);
  return items
    .toSorted((a, b) => (a.sortText ?? a.label).localeCompare(b.sortText ?? b.label))
    .slice(0, MAX_ITEMS)
    .map((i) => {
      const range = i.textEdit?.range ?? i.textEdit?.insert;
      const from = range ? positionToOffset(text, range.start) : offset;
      const to = range ? positionToOffset(text, range.end) : offset;
      const doc = typeof i.documentation === "string" ? i.documentation : i.documentation?.value;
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
