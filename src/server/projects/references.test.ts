import { expect, test } from "vitest";
import type { FileEntry } from "../../shared/doc.js";
import { followMoves } from "./references.js";

const files = [
  "main.typ",
  "refs.bib",
  "tools.typ",
  "img/a.png",
  "img/deep/b.png",
  "text/one.typ",
].map((path): FileEntry => ({ id: path, path, kind: "text" }));

function after(path: string, text: string, from: string, to: string) {
  const moved = (p: string) =>
    p === from || p.startsWith(`${from}/`) ? to + p.slice(from.length) : p;
  let out = text;
  for (const c of followMoves({ path, text }, files, moved).toReversed())
    out = out.slice(0, c.from) + c.insert + out.slice(c.to);
  return out;
}

test("paths in code follow, whatever function they are given to", () => {
  const to = (text: string) => after("main.typ", text, "img", "figures/raw");
  expect(to('#image("img/a.png", width: 3cm)')).toBe('#image("figures/raw/a.png", width: 3cm)');
  expect(to('#image("/img/a.png")')).toBe('#image("/figures/raw/a.png")');
  expect(to('#image("./img/a.png")')).toBe('#image("./figures/raw/a.png")');
  expect(to('#show: conf.with(logo: ("img/deep/b.png",))')).toBe(
    '#show: conf.with(logo: ("figures/raw/deep/b.png",))',
  );
  expect(to('#let pic(n) = image("img/" + n)')).toBe('#let pic(n) = image("figures/raw/" + n)');
  expect(to('Text #figure(image("img/a.png"), caption: [Nr #read("img/a.png")])')).toBe(
    'Text #figure(image("figures/raw/a.png"), caption: [Nr #read("figures/raw/a.png")])',
  );
});

test("names in text, comments, listings, formulas and packages stay", () => {
  for (const text of [
    'He said "img/a.png".',
    '// #image("img/a.png")\n/* "img/a.png" */',
    '`"img/a.png"`\n```typ\n#image("img/a.png")\n```',
    '$ x "img/a.png" $',
    '#import "@preview/img:0.1.0"',
    '#image("img/missing.png") #text(lang: "img")[x]',
  ])
    expect(after("main.typ", text, "img", "figures")).toBe(text);
});

test("a file that moves keeps finding its own files", () => {
  const text = '#import "../tools.typ": x\n#image("../img/a.png")\n#image("/img/a.png")';
  expect(after("text/one.typ", text, "text/one.typ", "one.typ")).toBe(
    '#import "tools.typ": x\n#image("img/a.png")\n#image("/img/a.png")',
  );
  expect(after("text/one.typ", text, "text", "a/b")).toBe(
    '#import "../../tools.typ": x\n#image("../../img/a.png")\n#image("/img/a.png")',
  );
});

test("a module keeps the name it is used by", () => {
  const to = (text: string) => after("main.typ", text, "tools.typ", "lib/my tools.typ");
  expect(to('#import "tools.typ"\n#tools.x')).toBe('#import "lib/my tools.typ" as tools\n#tools.x');
  expect(to('#import "tools.typ": x')).toBe('#import "lib/my tools.typ": x');
  expect(to('#import "tools.typ": *')).toBe('#import "lib/my tools.typ": *');
  expect(to('#import "tools.typ" as t')).toBe('#import "lib/my tools.typ" as t');
  expect(after("main.typ", '#import "tools.typ"', "tools.typ", "lib/tools.typ")).toBe(
    '#import "lib/tools.typ"',
  );
});
