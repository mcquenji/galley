import { expect, test } from "vitest";
import * as Y from "yjs";
import { filesMap, guessMainOf, mainFile, metaMap } from "./doc.js";
import {
  activeSource,
  bodyOf,
  escapeLatex,
  hasDocumentClass,
  headingsOf,
  packagesOf,
  preambleEnd,
  programOf,
  referencesIn,
  titleOf,
} from "./latex.js";

test("comments and listings do not count, and nothing moves", () => {
  const text =
    "50\\% off % \\input{a}\n\\\\% \\input{b}\n\\verb|%\\input{c}| x\n\\begin{verbatim}\n\\input{d}\n\\end{verbatim}\n\\input{e}";
  const active = activeSource(text);
  expect(active).toHaveLength(text.length);
  expect(active).toContain("50\\% off");
  expect(referencesIn(text).map((r) => r.path)).toEqual(["e"]);
  expect(hasDocumentClass("% \\documentclass{article}")).toBe(false);
});

test("the program is named, or follows from the packages", () => {
  expect(programOf("\\documentclass{article}")).toBe("pdflatex");
  expect(programOf("% !TEX program = lualatex\n\\usepackage{fontspec}")).toBe("lualatex");
  expect(programOf("%!TeX TS-program = xelatex\n")).toBe("xelatex");
  expect(programOf("% !TEX program = rm -rf\n")).toBe("pdflatex");
  expect(programOf("\\usepackage[no-math]{fontspec}")).toBe("xelatex");
  expect(programOf("% \\usepackage{fontspec}")).toBe("pdflatex");
  expect([...packagesOf("\\usepackage[a]{x, y}\n\\RequirePackage{z}")]).toEqual(["x", "y", "z"]);
});

test("titles and headings are read as text", () => {
  expect(titleOf("\\title[Short]{On \\emph{Heat} \\& Light\\thanks{Me {too}}}")).toBe(
    "On Heat & Light",
  );
  expect(titleOf("no title")).toBe(null);
  const text =
    "\\section{One}\n% \\section{Not}\n\\subsection*{T\\texorpdfstring{$x$}{ex}t}\n\\section[s]{Two {a}}";
  expect(headingsOf(text).map((h) => [h.level, h.text])).toEqual([
    [1, "One"],
    [2, "Text"],
    [1, "Two a"],
  ]);
  expect(text.slice(headingsOf(text)[2]?.from)).toBe("\\section[s]{Two {a}}");
});

test("paths are found where they stand", () => {
  const text =
    "\\includegraphics[width=\\linewidth]{img/a.png}\\bibliography{one, two}\\graphicspath{{img/}{b/}}\\input{\\jobname}\\input{ch/x}";
  const found = referencesIn(text);
  expect(found.map((r) => [r.command, r.path])).toEqual([
    ["includegraphics", "img/a.png"],
    ["bibliography", "one"],
    ["bibliography", "two"],
    ["graphicspath", "img/"],
    ["graphicspath", "b/"],
    ["input", "ch/x"],
  ]);
  for (const r of found) expect(text.slice(r.from, r.to)).toBe(r.path);
});

function project(files: Record<string, string>, main?: string) {
  const doc = new Y.Doc();
  for (const [path, text] of Object.entries(files)) {
    const f = new Y.Map<unknown>();
    f.set("path", path);
    f.set("kind", "text");
    f.set("text", new Y.Text(text));
    filesMap(doc).set(path, f);
  }
  if (main) metaMap(doc).set("main", main);
  return mainFile(doc)?.path ?? null;
}

test("the main file can be LaTeX, but Typst comes first", () => {
  const whole = "\\documentclass{article}";
  expect(project({ "a.tex": "x", "b.tex": whole })).toBe("b.tex");
  expect(project({ "a.tex": whole, "main.tex": whole })).toBe("main.tex");
  expect(project({ "main.tex": whole, "x.typ": "" })).toBe("x.typ");
  expect(project({ "main.tex": whole, "x.typ": "" }, "main.tex")).toBe("main.tex");
  expect(project({ "main.tex": "" })).toBe("main.tex");
  expect(project({ "notes.md": "" })).toBe(null);
  const guess = (files: Record<string, string>) => guessMainOf(Object.entries(files));
  expect(guess({ "ch/a.tex": "\\documentclass[../thesis]{subfiles}", "thesis.tex": whole })).toBe(
    "thesis.tex",
  );
  expect(guess({ "a.tex": "x" })).toBe(null);
  expect(guess({ "main.tex": whole, "figures/f.typ": "" })).toBe("main.tex");
});

test("lines for the preamble go below the packages", () => {
  const at = (text: string) => {
    const n = preambleEnd(text);
    return n === null ? null : `${text.slice(0, n)}|${text.slice(n)}`;
  };
  expect(at("\\documentclass{a}\n\\usepackage[\n  x\n]{b}\n\\title{c}\n\\begin{document}")).toBe(
    "\\documentclass{a}\n\\usepackage[\n  x\n]{b}|\n\\title{c}\n\\begin{document}",
  );
  expect(at("\\documentclass{a} % x\n\\begin{document}")).toBe(
    "\\documentclass{a} % x|\n\\begin{document}",
  );
  expect(at("\\documentclass{a}\\begin{document}")).toBe("\\documentclass{a}|\\begin{document}");
  expect(at("Only text")).toBe(null);
  expect(bodyOf("Only text")).toEqual({ from: 0, to: 9 });
  expect(bodyOf("\\documentclass{a}")).toBe(null);
  expect(escapeLatex("50% & {a}_b \\")).toBe("50\\% \\& \\{a\\}\\_b \\textbackslash{}");
});
