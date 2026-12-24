import { expect, test } from "vitest";
import { apply } from "./code";
import {
  append,
  type Figure,
  figuresIn,
  follow,
  isOlder,
  readFigure,
  remove,
  reorder,
} from "./figure";

const open = (doc: string): Figure => {
  const found = figuresIn(doc)[0];
  const f = found && readFigure(doc.slice(found.from, found.to), found.source);
  if (!f) throw new Error("no figure");
  return f;
};
const FL = '#import "@preview/fletcher:0.6.0" as fletcher: diagram, node as n, edge\n';

test("finds figures by what the file imports", () => {
  const doc = `${FL}#import "@preview/cetz:0.4.2"
#import "@preview/lilaq:0.7.0" as lq
= diagram(1)
#figure(diagram(n((0, 0), [A])), caption: [x])
#cetz.canvas({ import cetz.draw: * })
#lq.diagram(lq.plot((1, 2), (3, 4)))
#fletcher.diagram()
#canvas({})
`;
  expect(figuresIn(doc).map((f) => [f.source.pkg, doc.slice(f.from, f.from + 9)])).toEqual([
    ["fletcher", "diagram(n"],
    ["cetz", "cetz.canv"],
    ["lilaq", "lq.diagra"],
    ["fletcher", "fletcher."],
  ]);
  const [first] = figuresIn(doc);
  expect(doc.slice(first?.source.at.from, first?.source.at.to)).toBe("0.6.0");
  expect(figuresIn('#import "@preview/cetz:0.5.3": *\n#canvas({})')).toHaveLength(1);
  expect(figuresIn("#diagram()")).toEqual([]);
});

test("reads the items of a figure and keeps code apart", () => {
  const f = open(`${FL}#diagram(
  spacing: 2em,
  n((0, 0), [A]), // first
  for i in range(3) { n((i, 1))[x] },
  edge("->"),
)`);
  expect(f.items.map((x) => x.fn)).toEqual(["node", "", "edge"]);
  const g = open(`#import "@preview/cetz:0.5.3": canvas
#canvas(length: 1cm, {
  import "@preview/cetz:0.5.3": draw
  let r = 2
  draw.line((0, 0), (1, 1))
  draw.circle((0, 0), radius: r)
})`);
  expect(g.items.map((x) => x.fn)).toEqual(["line", "circle"]);
  expect(g.setup).toHaveLength(2);
});

test("adds, removes and reorders items without touching the others", () => {
  const f = open(`${FL}#diagram(
  spacing: 2em,
  n((0, 0), [A]), // first
  edge("->"), // second
)`);
  expect(apply(f.text, append(f, ["n((1, 0), [B])"]))).toBe(`#diagram(
  spacing: 2em,
  n((0, 0), [A]), // first
  edge("->"), // second
  n((1, 0), [B]),
)`);
  expect(apply(f.text, remove(f, [0]))).toBe(`#diagram(
  spacing: 2em,
  edge("->"), // second
)`);
  expect(apply(f.text, reorder(f, 0, "front"))).toBe(`#diagram(
  spacing: 2em,
  edge("->"), // first
  n((0, 0), [A]), // second
)`);
  const short = open(`${FL}#diagram(n((0, 0), [A]), n((1, 0), [B]))`);
  expect(apply(short.text, remove(short, [1]))).toBe("#diagram(n((0, 0), [A]))");
  expect(apply(short.text, remove(short, [0, 1]))).toBe("#diagram()");
  expect(apply(short.text, append(short, ['edge("->")']))).toBe(
    '#diagram(n((0, 0), [A]), n((1, 0), [B]), edge("->"))',
  );
  const empty = open(`${FL}#diagram()`);
  expect(apply(empty.text, append(empty, ["n((0, 0))"]))).toBe("#diagram(\n  n((0, 0)),\n)");
});

test("a selection stays with its items when someone else changes the figure", () => {
  const of = (...items: string[]) =>
    open(`${FL}#diagram(${items.map((x) => `[${x}]`).join(", ")})`);
  const before = of("a", "b", "c");
  expect(follow(before, of("x", "a", "b", "c"), [1])).toEqual([2]);
  expect(follow(before, of("a", "b", "x", "c"), [1, 2])).toEqual([1, 3]);
  expect(follow(before, of("a", "c"), [1, 2])).toEqual([1]);
  expect(follow(before, of("a", "b2", "c"), [1])).toEqual([1]);
  expect(follow(before, of("b", "c", "a"), [0])).toEqual([2]);
  expect(follow(before, of("b", "c", "a2"), [0])).toEqual([]);
  expect(follow(of("a", "b", "b"), of("a", "b"), [0, 2])).toEqual([0]);
});

test("works in code blocks", () => {
  const f = open(`#import "@preview/cetz:0.5.3"
#cetz.canvas({
  import cetz.draw: *
  line((0, 0), (1, 1)) // a
  circle((0, 0))
})`);
  expect(apply(f.text, append(f, ["rect((0, 0), (1, 1))"]))).toBe(`#cetz.canvas({
  import cetz.draw: *
  line((0, 0), (1, 1)) // a
  circle((0, 0))
  rect((0, 0), (1, 1))
})`);
  expect(apply(f.text, remove(f, [1]))).toBe(`#cetz.canvas({
  import cetz.draw: *
  line((0, 0), (1, 1)) // a
})`);
  const line = open(`#import "@preview/cetz:0.5.3"
#cetz.canvas({ import cetz.draw: *; line((0, 0), (1, 1)); circle((0, 0)) })`);
  expect(apply(line.text, remove(line, [0]))).toBe(
    "#cetz.canvas({ import cetz.draw: *; circle((0, 0)) })",
  );
  expect(apply(line.text, append(line, ["rect((0, 0), (1, 1))"]))).toBe(
    "#cetz.canvas({ import cetz.draw: *; line((0, 0), (1, 1)); circle((0, 0))\n  rect((0, 0), (1, 1))\n})",
  );
});

test("compares versions", () => {
  expect(isOlder("0.5.8", "0.6.0")).toBe(true);
  expect(isOlder("0.10.0", "0.6.0")).toBe(false);
  expect(isOlder("0.6.0", "0.6.0")).toBe(false);
});
