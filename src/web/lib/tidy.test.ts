import { expect, test } from "vitest";
import * as Y from "yjs";
import { rewrite } from "./tidy";

test("formatting leaves the text in between alone, and never cuts an emoji", () => {
  const cases = [
    ["#let  a=1\nHallo Welt\n#let  b=2\n", "#let a = 1\nHallo Welt\n#let b = 2\n"],
    ["a😀b  😁c", "a😁b 😀c"],
    ["😀😁", "😁"],
    ["", "x\n"],
    ["x", ""],
  ] as const;
  for (const [from, to] of cases) {
    const text = new Y.Doc().getText();
    text.insert(0, from);
    rewrite(text, to);
    expect(text.toString()).toBe(to);
  }
  const text = new Y.Doc().getText();
  text.insert(0, cases[0][0]);
  const cursor = Y.createRelativePositionFromTypeIndex(text, 14);
  rewrite(text, cases[0][1]);
  const at = Y.createAbsolutePositionFromRelativePosition(cursor, text.doc as Y.Doc)?.index ?? 0;
  expect(text.toString().slice(at)).toMatch(/^o Welt/);
});
