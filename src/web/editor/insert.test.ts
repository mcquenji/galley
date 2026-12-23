import { EditorState } from "@codemirror/state";
import { describe, expect, test } from "vitest";
import { type Asset, insertion, insertionBelow, usageOf } from "./insert";

const PNG: Asset = { path: "images/a.png" };
/** "|" marks the place in the source, and then the cursor in the result. */
function put(source: string, assets: Asset[] = [PNG], how: "at" | "below" = "at") {
  const at = source.indexOf("|");
  const state = EditorState.create({ doc: source.replace("|", "") });
  const spec =
    how === "at"
      ? insertion(state, { from: at, to: at }, assets)
      : insertionBelow(state, at, assets);
  if (!spec) return null;
  const next = state.update(spec).state;
  const text = next.doc.toString();
  const { head } = next.selection.main;
  return `${text.slice(0, head)}|${text.slice(head)}`;
}
const below = (source: string, assets?: Asset[]) => put(source, assets, "below");

test("every kind of file is used in its own way", () => {
  const code = (path: string, text?: string) => usageOf({ path, text }).code;
  expect(code("a.drawio.svg")).toBe('image("a.drawio.svg")');
  expect(code("a.pdf")).toBe('image("a.pdf")');
  expect(code("refs.bib", "")).toBe('bibliography("refs.bib")');
  expect(code("a.csv", "")).toBe(
    'table(columns: csv("a.csv").first().len(), ..csv("a.csv").flatten())',
  );
  expect(code("lab/Run 2.yml", "")).toBe('let run-2 = yaml("lab/Run 2.yml")');
  expect(code("let.json", "")).toBe('let data = json("let.json")');
  expect(code("a.py", "")).toBe('raw(read("a.py"), lang: "py", block: true)');
  expect(code("notes.md", "")).toBe('read("notes.md")');
  expect(code("one.typ", "= One\nText")).toBe('include "one.typ"');
  expect(code("lib.typ", '// Tools\n#import "x.typ"\n#let f(x) = [\n  = Hi\n]\n')).toBe(
    'import "lib.typ": *',
  );
  expect(insertion(EditorState.create(), { from: 0, to: 0 }, [{ path: "a.ttf" }])).toBeNull();
});

describe("at a place in the source", () => {
  test("in the text it gets a line of its own", () => {
    expect(put("|")).toBe('#image("images/a.png")|');
    expect(put("One |two")).toBe('One \n#image("images/a.png")|\ntwo');
    expect(put("- a\n  |\n")).toBe('- a\n  #image("images/a.png")|\n');
    expect(put("|", [PNG, { path: "b.pdf" }])).toBe('#image("images/a.png")\n#image("b.pdf")|');
  });
  test("in code there is no #, and arguments are separated", () => {
    expect(put("#figure(|)")).toBe('#figure(image("images/a.png")|)');
    expect(put("#figure(|caption: [A])")).toBe('#figure(image("images/a.png")|, caption: [A])');
    expect(put("#figure(\n  |\n  caption: [A],\n)")).toBe(
      '#figure(\n  image("images/a.png")|,\n  caption: [A],\n)',
    );
    expect(put("#grid(columns: 2|)")).toBe('#grid(columns: 2, image("images/a.png")|)');
    expect(put("#{\n  |\n}")).toBe('#{\n  image("images/a.png")|\n}');
    expect(put("#figure(caption: [|])")).toBe('#figure(caption: [#image("images/a.png")|])');
    expect(put("#f(|)", [{ path: "a.json", text: "{}" }])).toBe('#f("a.json"|)');
  });
  test("between quotes only the path is needed", () => {
    expect(put('#image("|")')).toBe('#image("images/a.png|")');
    expect(put('#image("old|.jpg", width: 2cm)')).toBe('#image("images/a.png|", width: 2cm)');
    expect(put('#image("old.jpg")|')).toBe('#image("old.jpg")\n#image("images/a.png")|');
  });
  test("a written diagram brings its package along, once", () => {
    const d = { path: "a.mmd", text: "" };
    const first = put("= Hi\n|", [d]);
    expect(first).toBe('#import "@preview/merman:0.7.0"\n= Hi\n#merman.mermaid(read("a.mmd"))|');
    expect(put(`${first}`, [d])?.match(/#import/g)).toHaveLength(1);
    expect(put("|", [d])).toBe('#import "@preview/merman:0.7.0"\n#merman.mermaid(read("a.mmd"))|');
  });
});

describe("below a place on the page", () => {
  test("as a paragraph of its own", () => {
    expect(below("= A\n\nO|ne\nmore *b*\n\nTwo\n")).toBe(
      '= A\n\nOne\nmore *b*\n\n#image("images/a.png")|\n\nTwo\n',
    );
    expect(below("= |A\nOne")).toBe('= A\n\n#image("images/a.png")|\n\nOne');
    expect(below("O|ne\n= B")).toBe('One\n\n#image("images/a.png")|\n\n= B');
    expect(below("- o|ne\n- two\n")).toBe('- one\n- two\n\n#image("images/a.png")|\n');
    expect(below("O|ne")).toBe('One\n\n#image("images/a.png")|');
  });
  test("next to a figure, but inside of a section in brackets", () => {
    expect(below("#figure(f(), caption: [H|i])\n\nB")).toBe(
      '#figure(f(), caption: [Hi])\n\n#image("images/a.png")|\n\nB',
    );
    expect(below("#box[\n  A|a\n\n  Bb\n]\n")).toBe(
      '#box[\n  Aa\n\n  #image("images/a.png")|\n\n  Bb\n]\n',
    );
  });
  test("between a paragraph and the picture right behind it", () => {
    expect(below('O|ne\n#image("b.png")\nTwo')).toBe(
      'One\n\n#image("images/a.png")|\n\n#image("b.png")\nTwo',
    );
    expect(below('One\n#image("|b.png")\nTwo')).toBe(
      'One\n#image("b.png")\n\n#image("images/a.png")|\n\nTwo',
    );
    expect(below("O|ne #lorem(3)\n#lorem(3)\n")).toBe(
      'One #lorem(3)\n#lorem(3)\n\n#image("images/a.png")|\n',
    );
  });
  test("not into the code of a template", () => {
    expect(below("#let f(x) = [\n  Dear| x\n\n  Bye\n]\n")).toBeNull();
  });
});
