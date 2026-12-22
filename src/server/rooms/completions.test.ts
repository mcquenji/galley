import { expect, test } from "vitest";
import { toCompletions } from "./completions.js";

test("a function's call comes before its bare name, and is found by it", () => {
  const range = { start: { line: 0, character: 1 }, end: { line: 0, character: 4 } };
  const item = (label: string, newText: string, sortText: string) => ({
    label,
    sortText,
    insertTextFormat: 2,
    textEdit: { newText, range },
  });
  const items = toCompletions(
    [
      item("table", "table", "1"),
      item("table.bracket", "table[x]", "2"),
      item("table.paren", "table(x)", "3"),
      item("table.where", "table.where(x)", "4"),
      item("strong", "strong(x)", "0"),
    ],
    "#tab",
    4,
  );
  expect(items.map((i) => [i.label, i.insert, i.filterText])).toEqual([
    ["strong", "strong(x)", undefined],
    ["table()", "table(x)", "table"],
    ["table[]", "table[x]", "table"],
    ["table", "table", undefined],
    ["table.where", "table.where(x)", undefined],
  ]);
  expect(items[0]).toMatchObject({ before: 3, after: 0, snippet: true });
});
