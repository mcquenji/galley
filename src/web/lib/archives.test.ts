import { strToU8, zipSync } from "fflate";
import { describe, expect, test } from "vitest";
import { pack, readProjects } from "./archives";

const zip = (files: Record<string, string | Uint8Array>) =>
  zipSync(
    Object.fromEntries(
      Object.entries(files).map(([p, t]) => [p, typeof t === "string" ? strToU8(t) : t]),
    ),
  );
const brief = (name: string, data: Uint8Array) =>
  readProjects(name, data).map((p) => [p.name, Object.keys(p.files).sort(), p.main]);

describe("archives from typst.app", () => {
  test("a backup of one project, with or without a folder around it", () => {
    const files = { "main.typ": "= Hi", "chapters/a.typ": "a", "refs.bib": "" };
    const expected = [["Thesis", ["chapters/a.typ", "main.typ", "refs.bib"], "main.typ"]];
    expect(brief("Thesis (2).zip", zip(files))).toEqual(expected);
    const inFolder = Object.fromEntries(Object.entries(files).map(([p, t]) => [`x/${p}`, t]));
    expect(brief("Thesis.zip", zip(inFolder))).toEqual(expected);
  });
  test("everything at once, in folders or in archives", () => {
    const both = [
      ["One", ["main.typ"], "main.typ"],
      ["Two", ["img/a.png", "sheet.typ"], "sheet.typ"],
    ];
    const one = { "main.typ": "1" };
    const two = { "sheet.typ": "2", "img/a.png": "x" };
    expect(
      brief(
        "data.zip",
        zip({
          "account.json": "{}",
          "projects/One/main.typ": "1",
          "projects/Two/sheet.typ": "2",
          "projects/Two/img/a.png": "x",
        }),
      ),
    ).toEqual(both);
    expect(brief("data.zip", zip({ "One.zip": zip(one), "Two.zip": zip(two) }))).toEqual(both);
  });
  test("keeps a project together whose main file is in a folder", () => {
    for (const cover of ["../cover.png", "/cover.png"]) {
      const files = { "src/main.typ": `#image("${cover}")`, "cover.png": "x", "b/c.typ": "" };
      expect(brief("Book.zip", zip(files))).toEqual([
        ["Book", ["b/c.typ", "cover.png", "src/main.typ"], "src/main.typ"],
      ]);
    }
  });
  test("asks for the main file only if it is not clear", () => {
    const found = (files: Record<string, string>) => readProjects("p.zip", zip(files))[0];
    expect(found({ "main.typ": "", "b.typ": "" })?.choices).toEqual([]);
    expect(
      found({ "a.typ": "#let x = 1", "thesis.typ": '#import "a.typ": x', "z.typ": "" }),
    ).toMatchObject({ main: "thesis.typ", choices: ["a.typ", "thesis.typ", "z.typ"] });
  });
  test("has nothing to offer without Typst files, and says what cannot be read", () => {
    expect(brief("p.zip", zip({ "a.txt": "", "__MACOSX/main.typ": "" }))).toEqual([]);
    expect(() => readProjects("p.zip", strToU8("no zip"))).toThrow("not a readable ZIP");
  });
  test("packs a project again", async () => {
    const [p] = readProjects("p.zip", zip({ "x/main.typ": "= Ä" }));
    const again = readProjects("q.zip", new Uint8Array(await pack(p?.files ?? {}).arrayBuffer()));
    expect(again[0]).toMatchObject({ name: "q", main: "main.typ" });
  });
});

describe("archives from Overleaf", () => {
  const DOC = "\\documentclass{article}\\begin{document}\\input{text/one}\\end{document}";
  test("one project, or an archive for each", () => {
    const files = { "main.tex": DOC, "text/one.tex": "1", "fig/plot.typ": "#x" };
    const expected = ["Paper", ["fig/plot.typ", "main.tex", "text/one.tex"], "main.tex"];
    expect(brief("Paper.zip", zip(files))).toEqual([expected]);
    expect(
      brief(
        "Overleaf Projects (2 items).zip",
        zip({ "Paper.zip": zip(files), "B.zip": zip({ "b.tex": DOC }) }),
      ),
    ).toEqual([expected, ["B", ["b.tex"], "b.tex"]]);
  });
  test("chapters are no documents, and no choice for the main file", () => {
    const found = (files: Record<string, string>) => readProjects("p.zip", zip(files));
    expect(found({ "one.tex": "1" })).toEqual([]);
    expect(found({ "one.tex": "1", "thesis.tex": DOC })[0]).toMatchObject({
      main: "thesis.tex",
      choices: [],
    });
    expect(found({ "a.tex": DOC, "b.tex": DOC })[0]?.choices).toEqual(["a.tex", "b.tex"]);
  });
});
