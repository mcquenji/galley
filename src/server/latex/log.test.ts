import path from "node:path";
import { expect, test } from "vitest";
import { readBibliographyLog, readLog } from "./log.js";

const read = (log: string) =>
  readLog(log, {
    main: "main.tex",
    relative: (f) => {
      const rel = path.relative("/p", path.resolve("/p", f));
      return rel.startsWith("..") ? null : rel;
    },
  }).map((p) => `${p.path}:${p.line + 1} ${p.severity} ${p.message}`);

test("errors and warnings belong to the file that was being read", () => {
  const log = `This is pdfTeX, Version 3.14
entering extended mode
(./main.tex
LaTeX2e <2023-11-01>
(/usr/share/texlive/texmf-dist/tex/latex/base/article.cls
Document Class: article 2023/05/17
(/usr/share/texlive/size10.clo))
Package epstopdf Warning: Shell escape feature is not enabled.

(./chapters/a.tex
./chapters/a.tex:12: Undefined control sequence.
l.12 Some text \\foo
                  and more
The control sequence at the end of the top line
of your error message was never \\def'ed.

LaTeX Warning: Reference \`nope' on page 3 undefined on input line 10.

Overfull \\hbox (25.4pt too wide) in paragraph at lines 20--21
[]\\OT1/cmr/m/n/10 Text with ) a bracket (

Overfull \\hbox (1.4pt too wide) in paragraph at lines 30--31
[]\\OT1/cmr/m/n/10 Text

) [1]

Package hyperref Warning: Token not allowed in a PDF string (Unicode):
(hyperref)                removing \`math shift' on input line 7.

./main.tex:30: LaTeX Error: File \`nowhere.sty' not found.

Type X to quit or <RETURN> to proceed,

l.30 \\usepackage
               {x}
./main.tex:31: Emergency stop.
<*> main.tex
LaTeX Warning: Label(s) may have changed. Rerun to get cross-references right.
)`;
  expect(read(log)).toEqual([
    "chapters/a.tex:12 error Undefined control sequence: \\foo",
    "chapters/a.tex:10 warning Reference `nope' on page 3 undefined",
    "chapters/a.tex:20 warning Sticks out into the margin by 25 pt.",
    "main.tex:7 warning hyperref: Token not allowed in a PDF string (Unicode): removing `math shift'",
    "main.tex:30 error File `nowhere.sty' not found.",
  ]);
});

test("an error in a package shows up in the file that uses it", () => {
  expect(
    read(`(./main.tex (/usr/share/x.sty
/usr/share/x.sty:40: Package x Error: Too old.
l.40 \\foo
`),
  ).toEqual(["main.tex:1 error x: Too old."]);
  // Without a place of its own, the line belongs to the file that is open.
  expect(
    read(`(./main.tex (./a.tex)
! LaTeX Error: File \`no.tex' not found.

Enter file name:
./main.tex:4: Emergency stop.
<read *>
l.4 \\input{no}
./main.tex:4:  ==> Fatal error occurred, no output PDF file produced!
`),
  ).toEqual(["main.tex:4 error File `no.tex' not found."]);
});

test("bibliography tools", () => {
  const log = `[1] Biber.pm:1> INFO - x
[2] Utils.pm:411> ERROR - Cannot find 'nope.bib'!
[3] Utils.pm:411> ERROR - BibTeX subsystem: /tmp/biber_tmp_x/refs.bib_123.utf8, line 3, syntax error: found "}"
I was expecting a \`,' or a \`}'---line 5 of file refs.bib
Warning--I didn't find a database entry for "x"`;
  expect(readBibliographyLog(log, ["lit/refs.bib"], "main.tex")).toMatchObject([
    { path: "main.tex", message: "Cannot find 'nope.bib'!" },
    { path: "lit/refs.bib", line: 2, message: 'syntax error: found "}"' },
    { path: "lit/refs.bib", line: 4, message: "I was expecting a `,' or a `}'" },
  ]);
});

test("a line in a file that TeX wrote is not a line of the document", () => {
  const log = [
    "(./main.tex",
    "Package shellesc Warning: Shell escape disabled on input line 73.",
    "(/out/main.bbl",
    "",
    "LaTeX Warning: Empty `thebibliography' environment on input line 3.",
    "",
    "))",
  ].join("\n");
  const relative = (f: string) => (f.startsWith("/out") ? null : f.replace("./", ""));
  expect(readLog(log, { main: "main.tex", relative })).toEqual([
    {
      path: "main.tex",
      line: 0,
      severity: "warning",
      message: "Empty `thebibliography' environment",
    },
  ]);
});

test("a log that was made to be slow is not", () => {
  const start = performance.now();
  const deep = "(".repeat(300_000);
  const warnings = "LaTeX Warning: Same\n\n".repeat(100_000);
  const blank = `LaTeX Warning: ${" ".repeat(300_000)}x\n\n`;
  // Not a line break for TeX, but for a pattern.
  const breaks = ["\u2028", "\r"].map((b) => `LaTeX Warning: y\n${" ".repeat(300_000)}z${b}\n\n`);
  const found = readLog(`${deep}\n${warnings}${blank}${breaks.join("")}`, {
    main: "main.tex",
    relative: () => null,
  });
  expect(found.map((p) => p.message)).toEqual(["Same", "x", "y z"]);
  expect(performance.now() - start).toBeLessThan(5_000);
});
