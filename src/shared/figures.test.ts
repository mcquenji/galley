import { expect, test } from "vitest";
import { graphicFolders, graphicOf, sourceOfGraphic } from "./figures";

test("a picture in LaTeX can be made from another file", () => {
  const of = (wanted: string, ...paths: string[]) => sourceOfGraphic(wanted, new Set(paths));
  expect(graphicOf("a/plot.typ")).toBe("a/plot.pdf");
  expect(graphicOf("a.drawio.svg")).toBe("a.drawio.pdf");
  expect(graphicOf("a.png")).toBe("a.png");
  expect(of("a/plot.pdf", "a/plot.typ", "plot.typ")).toBe("a/plot.typ");
  expect(of("a/plot", "a/plot.typ")).toBe("a/plot.typ");
  // What is still being drawn is newer than a PDF of it, but a logo's PDF was made on purpose.
  expect(of("flow.pdf", "flow.mmd", "flow.pdf")).toBe("flow.mmd");
  expect(of("a.drawio.pdf", "a.drawio.svg", "a.drawio.pdf")).toBe("a.drawio.svg");
  expect(of("logo.pdf", "logo.svg", "logo.pdf")).toBe(null);
  expect(of("logo.pdf", "logo.svg")).toBe("logo.svg");
  expect(of("photo", "photo.png", "photo.svg")).toBe(null);
  expect(of("photo.png", "photo.png", "photo.svg")).toBe(null);
  expect(of("none.pdf", "other.typ")).toBe(null);
});

test("pictures are looked for in the folders that the document names", () => {
  expect(graphicFolders("main.tex", "\\graphicspath{{img/}{./b/c/}}")).toEqual(["", "img", "b/c"]);
  expect(graphicFolders("doc/main.tex", "\\graphicspath{{../img/}{../../x/}}")).toEqual([
    "doc",
    "img",
  ]);
});
