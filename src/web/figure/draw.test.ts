import { expect, test } from "vitest";
import { apply, type Edit } from "./code";
import { drawCanvas, headsCode, placesOf, readHeads } from "./draw";
import { type Figure, figuresIn, readFigure } from "./figure";
import type { Matrix, XY } from "./probe";

const HEAD = `#import "@preview/cetz:0.5.3"\n`;
function open(body: string): Figure {
  const src = `${HEAD}#cetz.canvas({\n  import cetz.draw: *\n${body}\n})`;
  const found = figuresIn(src)[0];
  const f = found && readFigure(src.slice(found.from, found.to), found.source);
  if (!f) throw new Error("unreadable");
  return f;
}
/** Points where Typst would find them; names stand for (9, 9). */
function canvas(body: string, matrix: Matrix = [1, 0, 0, 1, 0, 0]) {
  const f = open(body);
  const [a, b, c, d, x, y] = matrix;
  const items = Object.fromEntries(
    f.items.map((item) => {
      let last: XY = [0, 0];
      const points = placesOf(item).map((p): XY => {
        const [u, v] = p.at ?? [9, 9];
        last = p.kind === "rel" ? [last[0] + u, last[1] + v] : [u, v];
        return [a * last[0] + c * last[1] + x, b * last[0] + d * last[1] + y];
      });
      return [item.i, { points, matrix, paths: [], box: null, nodes: [null, null] as never }];
    }),
  );
  const canvas = drawCanvas(f, { unit: 28.35, terminals: {}, matrix, items });
  const after = (change: { edits: Edit[] } | null) =>
    apply(f.text, change?.edits ?? [])
      .split("\n")
      .slice(2, -1)
      .join("\n");
  return { c: canvas, after };
}

test("moves what is written in numbers, and leaves the rest", () => {
  const { c, after } = canvas(`  line((0, 0), (rel: (1, 1)), "a.north", stroke: red) // keep
  rect((1, 1), (2, 2), name: "a")`);
  expect(
    after(c.move([0, 1], [0, 0], [1.1, 0], false).change),
  ).toBe(`  line((1, 0), (rel: (1, 1)), "a.north", stroke: red) // keep
  rect((2, 1), (3, 2), name: "a")`);
});

test("moves a point without its neighbor", () => {
  const { c, after } = canvas("  line((0, 0), (rel: (1, 1)), (rel: (1, 0)))");
  expect(after(c.drag(0, "p1", [2, 2], false, null).change)).toBe(
    "  line((0, 0), (rel: (2, 2)), (rel: (0, -1)))",
  );
  expect(after(c.drag(0, "p0", [-1, 0], false, null).change)).toBe(
    "  line((-1, 0), (rel: (2, 1)), (rel: (1, 0)))",
  );
});

test("adds points, and resizes by corners and radii", () => {
  const { c, after } = canvas("  line((0, 0), (2, 0))\n  rect((0, 0), (2, 1))\n  circle((1, 1))");
  expect(after(c.drag(0, "m0", [1, 1], false, null).change)).toContain(
    "line((0, 0), (1, 1), (2, 0))",
  );
  expect(after(c.drag(1, "c0", [-1, 3], false, null).change)).toContain("rect((-1, 0), (2, 3))");
  expect(after(c.drag(2, "rx", [2.5, 1], false, null).change)).toContain(
    "circle((1, 1), radius: 1.5)",
  );
});

test("works inside a turned figure", () => {
  // A quarter turn to the left.
  const { c, after } = canvas("  circle((1, 0), radius: 2)", [0, 1, -1, 0, 0, 0]);
  expect(after(c.move([0], [0, 1], [0, 2], false).change)).toBe("  circle((2, 0), radius: 2)");
  expect(
    after(
      c.place(
        "line",
        [
          [0, 0],
          [0, 3],
        ],
        false,
        [],
      ).change,
    ),
  ).toContain("line((0, 0), (3, 0))");
});

test("draws with the names the figure already uses", () => {
  const src = `#import "@preview/cetz:0.5.3": canvas, draw\n#canvas({\n  draw.line((0, 0), (1, 1))\n})`;
  const found = figuresIn(src)[0];
  const f = found && readFigure(src.slice(found.from, found.to), found.source);
  if (!f) throw new Error("unreadable");
  const identity: Matrix = [1, 0, 0, 1, 0, 0];
  const c = drawCanvas(f, { unit: 1, terminals: {}, matrix: identity, items: {} });
  const of = (tool: string, p: XY[]) =>
    apply(f.text, c.place(tool, p, false, []).change?.edits ?? []);
  expect(
    of("rect", [
      [0, 0],
      [1, 2],
    ]),
  ).toContain("\n  draw.rect((0, 0), (1, 2))");
  expect(
    of("angle", [
      [0, 0],
      [1, 0],
      [0, 1],
    ]),
  ).toContain('import "@preview/cetz:0.5.3": angle');
  // Nothing of any size.
  expect(
    c.place(
      "rect",
      [
        [0, 0],
        [0, 2],
      ],
      false,
      [],
    ).change,
  ).toBeNull();
});

test("frees what hung on something that is removed", () => {
  const { c, after } = canvas(`  rect((1, 1), (2, 2), name: "a")\n  line((0, 0), "a.north")`);
  expect(after(c.remove([0]))).toBe("  line((0, 0), (9, 9))");
});

test("copies without the name", () => {
  const { c, after } = canvas(`  rect((1, 1), (2, 2), name: "a", fill: red)`);
  expect(after(c.duplicate([0]))).toBe(
    `  rect((1, 1), (2, 2), name: "a", fill: red)\n  rect((1.5, 0.5), (2.5, 1.5), fill: red)`,
  );
});

test("reads and writes arrowheads", () => {
  const heads = (mark: string) => {
    const call = open(`  line((0, 0), (1, 0), mark: ${mark})`).items[0]?.call;
    return call ? readHeads(call) : null;
  };
  for (const h of [
    { start: "", end: ">*" },
    { start: "|", end: ">" },
    { start: "o*", end: ">*" },
    { start: "|", end: ">*" },
  ])
    expect(heads(headsCode(h, "blue") ?? "none")).toEqual(h);
  expect(heads('(symbol: ">")')).toEqual({ start: ">", end: ">" });
  expect(heads('(end: ">", scale: 2)')).toBeNull();
  expect(headsCode({ start: "", end: "" }, "black")).toBeNull();
});
