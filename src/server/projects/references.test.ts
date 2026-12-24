import { describe, expect, test } from "vitest";
import type { FileEntry } from "../../shared/doc.js";
import { followMoves, followMovesInLatex } from "./references.js";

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

describe("in LaTeX", () => {
  const paths = [
    "main.tex",
    "refs.bib",
    "my.sty",
    "img/a.png",
    "img/flow.typ",
    "logos/b.png",
    "logos/other.png",
    "text/one.tex",
  ];
  const main = { path: "main.tex", text: "\\graphicspath{{logos/}}" };
  const latex = (text: string, from: string, to: string, file = "main.tex", of = main) => {
    const moved = (p: string) =>
      p === from || p.startsWith(`${from}/`) ? to + p.slice(from.length) : p;
    const list = paths.map((path): FileEntry => ({ id: path, path, kind: "text" }));
    let out = text;
    for (const c of followMovesInLatex({ path: file, text }, of, list, moved).toReversed())
      out = out.slice(0, c.from) + c.insert + out.slice(c.to);
    return out;
  };

  test("paths start at the main file, and may leave out the ending", () => {
    const to = (text: string, file?: string) => latex(text, "img", "figures/raw", file);
    expect(to("\\includegraphics[width=1cm]{img/a.png}")).toBe(
      "\\includegraphics[width=1cm]{figures/raw/a.png}",
    );
    expect(to("\\includegraphics{./img/a}", "text/one.tex")).toBe(
      "\\includegraphics{./figures/raw/a}",
    );
    expect(to("\\includegraphics{img/flow.pdf}")).toBe("\\includegraphics{figures/raw/flow.pdf}");
    for (const text of ["% \\input{img/a.png}", "\\verb|\\input{img/a.png}|", "See img/a.png"])
      expect(to(text)).toBe(text);
  });
  test("every kind of command follows", () => {
    expect(latex("\\input{text/one}\\include{text/one.tex}", "text/one.tex", "text/two.tex")).toBe(
      "\\input{text/two}\\include{text/two.tex}",
    );
    expect(latex("\\bibliography{refs,other}", "refs.bib", "lit/all.bib")).toBe(
      "\\bibliography{lit/all,other}",
    );
    expect(latex("\\usepackage{graphicx, my}", "my.sty", "style/my.sty")).toBe(
      "\\usepackage{graphicx, style/my}",
    );
    expect(latex("\\includegraphics{img/flow}", "img/flow.typ", "img/new.typ")).toBe(
      "\\includegraphics{img/new}",
    );
  });
  test("a folder for pictures moves along with them", () => {
    expect(latex(main.text, "logos", "img/logos")).toBe("\\graphicspath{{img/logos/}}");
    expect(latex("\\includegraphics{b}", "logos", "img/logos")).toBe("\\includegraphics{b}");
    expect(latex("\\includegraphics{b}", "logos/b.png", "logos/c.png")).toBe(
      "\\includegraphics{c}",
    );
    expect(latex("\\includegraphics{b}", "logos/b.png", "img/b.png")).toBe(
      "\\includegraphics{img/b}",
    );
  });
  test("moving the main file changes everything else", () => {
    expect(latex("\\input{text/one}\\includegraphics{b.png}", "main.tex", "src/main.tex")).toBe(
      "\\input{../text/one}\\includegraphics{b.png}",
    );
    expect(latex(main.text, "main.tex", "src/main.tex")).toBe("\\graphicspath{{../logos/}}");
  });
});
