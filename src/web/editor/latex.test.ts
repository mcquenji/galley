import { indentUnit } from "@codemirror/language";
import { EditorState, type TransactionSpec } from "@codemirror/state";
import { describe, expect, test } from "vitest";
import type { Asset } from "./insert";
import {
  canInsertLatex,
  latexInsertion,
  latexInsertionBelow,
  latexUsageOf,
  preambleLines,
} from "./insert-latex";
import { enter, toggleHeading, toggleList } from "./latex-edit";
import { foldRange, latexSyntax } from "./latex-language";

/** "|" marks the cursor, or both ends of what is marked. */
function stateOf(source: string) {
  const [a = "", b = "", c] = source.split("|");
  return EditorState.create({
    doc: a + b + (c ?? ""),
    selection: { anchor: a.length, head: c === undefined ? a.length : a.length + b.length },
    extensions: [indentUnit.of("  "), latexSyntax()],
  });
}
function run(source: string, how: (s: EditorState) => TransactionSpec | null) {
  const state = stateOf(source);
  const spec = how(state);
  if (!spec) return null;
  const next = state.update(spec).state;
  const text = next.doc.toString();
  const { head } = next.selection.main;
  return `${text.slice(0, head)}|${text.slice(head)}`;
}

describe("enter", () => {
  test("closes an environment that was just begun", () => {
    expect(run("\\begin{center}|\n", enter)).toBe("\\begin{center}\n  |\n\\end{center}\n");
    expect(run("  \\begin{table}[ht]|", enter)).toBe("  \\begin{table}[ht]\n    |\n  \\end{table}");
    expect(run("\\begin{itemize|}", enter)).toBe("\\begin{itemize}\n  \\item |\n\\end{itemize}");
    expect(run("\\begin{document}|", enter)).toBe("\\begin{document}\n|\n\\end{document}");
  });
  test("but not one that has an end", () => {
    expect(run("\\begin{center}|\nA\n\\end{center}", enter)).toBeNull();
    expect(run("\\begin{a}|\n\\begin{a}\n\\end{a}", enter)).toContain("|\n\\end{a}\n\\begin{a}");
    expect(run("% \\end{a}\n\\begin{a}|", enter)).toContain("|\n\\end{a}");
  });
  test("goes on with a list, and ends it at an empty item", () => {
    expect(run("  \\item One|", enter)).toBe("  \\item One\n  \\item |");
    expect(run("\\item[A] One|", enter)).toBe("\\item[A] One\n\\item [|]");
    expect(run("\\item One\n\\item |\n\\end{itemize}", enter)).toBe(
      "\\item One\n|\n\\end{itemize}",
    );
    expect(run("\\item On|e", enter)).toBeNull();
    expect(run("Text|", enter)).toBeNull();
  });
});

test("headings and lists can be switched on and off", () => {
  expect(run("  One| two", toggleHeading)).toBe("  \\section{One two|}");
  expect(run("\\subsection*{One {b}}|\n", toggleHeading)).toBe("One {b}|\n");
  const list = "\\begin{itemize}\n  \\item a\n  \\item b|\n\\end{itemize}\nx";
  expect(run("|a\n\nb|\nx", toggleList)).toBe(list);
  expect(run("\\begin{itemize}\n  |\\item a\n  \\item b|\n\\end{itemize}\nx", toggleList)).toBe(
    "a\nb|\nx",
  );
});

test("sections and environments can be folded", () => {
  const doc =
    "\\section{A}\nx\n\\subsection{B}\ny\n\n\\section{C}\n\\begin{a}\n\\begin{a}\n\\end{a}\nz\n\\end{a}\n\\end{document}";
  const state = EditorState.create({ doc });
  const fold = (line: number) => {
    const l = state.doc.line(line);
    const r = foldRange(state, l.from, l.to);
    return r && doc.slice(r.from, r.to);
  };
  expect(fold(1)).toBe("\nx\n\\subsection{B}\ny");
  expect(fold(3)).toBe("\ny");
  expect(fold(7)).toBe("\n\\begin{a}\n\\end{a}\nz");
  expect(fold(8)).toBeNull();
  expect(fold(2)).toBeNull();
});

const PNG: Asset = { path: "images/a.png" };
const SHOWN = "\\includegraphics[width=\\linewidth]{images/a.png}";
const none = new Set<string>();

test("every kind of file is used in its own way", () => {
  const code = (path: string, text?: string, loaded = none) =>
    latexUsageOf({ path, text }, loaded).code;
  expect(code("a/b.drawio.svg")).toContain("{a/b.drawio.pdf}");
  expect(code("fig.typ", "#x")).toBe("\\includegraphics{fig.pdf}");
  expect(code("flow.mmd", "")).toContain("{flow.pdf}");
  expect(code("logo.svg")).toContain("{logo.pdf}");
  expect(code("parts/one.tex", "")).toBe("\\input{parts/one}");
  expect(code("refs.bib", "")).toBe("\\bibliographystyle{plain}\n\\bibliography{refs}");
  expect(code("refs.bib", "", new Set(["biblatex"]))).toBe("\\printbibliography");
  expect(code("a.csv", "")).toBe("\\csvautotabular{a.csv}");
  expect(code("a.py", "print(1)")).toBe("\\lstinputlisting[language=Python]{a.py}");
  expect(code("a.py", "print('ä')")).toBe("\\verbatiminput{a.py}");
  expect(canInsertLatex("a.ttf")).toBe(false);
});

describe("inserting", () => {
  const put = (source: string, assets = [PNG], loaded = none) =>
    run(source, (s) => {
      const r = latexInsertion(s, s.selection.main, assets, loaded);
      return r?.spec ?? null;
    });
  const below = (source: string) =>
    run(source, (s) => latexInsertionBelow(s, s.selection.main.head, [PNG], none)?.spec ?? null);

  test("on a line of its own, and never before the text begins", () => {
    expect(put("|")).toBe(`${SHOWN}|`);
    expect(put("One |two")).toBe(`One \n${SHOWN}|\ntwo`);
    expect(put("  \\centering\n  |\n")).toBe(`  \\centering\n  ${SHOWN}|\n`);
    expect(put("|\\documentclass{a}\n\\begin{document}\nHi\n\\end{document}")).toBe(
      `\\documentclass{a}\n\\begin{document}\nHi\n${SHOWN}|\n\\end{document}`,
    );
  });
  test("between the braces only the path is needed", () => {
    expect(put("\\includegraphics{|}")).toBe("\\includegraphics{images/a.png|}");
    expect(put("\\includegraphics[width=2cm]{old|.jpg}")).toBe(
      "\\includegraphics[width=2cm]{images/a.png|}",
    );
    expect(put("\\input{|}", [{ path: "b/c.tex", text: "" }])).toBe("\\input{b/c|}");
    expect(put("\\textbf{a |}")).toBe(`\\textbf{a \n${SHOWN}|}`);
  });
  test("what the preamble lacks is added there", () => {
    const state = EditorState.create({ doc: "" });
    const files = [PNG, { path: "b.png" }, { path: "my.sty", text: "" }];
    const r = latexInsertion(state, { from: 0, to: 0 }, files, none);
    expect(r).toMatchObject({ packages: ["graphicx"], preamble: ["\\usepackage{my}"] });
    expect(r && preambleLines("\\usepackage{my}", r)).toEqual(["\\usepackage{graphicx}"]);
    expect(
      latexInsertion(state, { from: 0, to: 0 }, [PNG], new Set(["graphicx"]))?.packages,
    ).toEqual([]);
  });
  test("below a place on the page, as a paragraph of its own", () => {
    expect(below("O|ne\nmore\n\nTwo")).toBe(`One\nmore\n\n${SHOWN}|\n\nTwo`);
    expect(below("\\section{|A}\nOne")).toBe(`\\section{A}\n\n${SHOWN}|\n\nOne`);
    expect(below("O|ne\n\\section{B}")).toBe(`One\n\n${SHOWN}|\n\n\\section{B}`);
    expect(
      below("\\begin{table}\n\\begin{tabular}{l}\na|\n\\end{tabular}\n\\end{table}\nTwo"),
    ).toBe(
      `\\begin{table}\n\\begin{tabular}{l}\na\n\\end{tabular}\n\\end{table}\n\n${SHOWN}|\n\nTwo`,
    );
    expect(below("\\begin{frame}\nA|\n\\end{frame}")).toBe(
      `\\begin{frame}\nA\n\n${SHOWN}|\n\n\\end{frame}`,
    );
    expect(below("\\documentclass{a}\\title{|A}\\begin{document}\\end{document}")).toBeNull();
  });
});
