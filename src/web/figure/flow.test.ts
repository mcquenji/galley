import { expect, test } from "vitest";
import { apply } from "./code";
import { type Figure, figuresIn, readFigure } from "./figure";
import {
  classCode,
  flowCanvas,
  readClass,
  readEdge,
  readFlow,
  readMarks,
  setEdgeLabel,
  setMarks,
  spots,
} from "./flow";
import type { Geometry, XY } from "./probe";

const FL = '#import "@preview/fletcher:0.6.0": diagram, node, edge\n';
const open = (body: string): Figure => {
  const doc = `${FL}#diagram(\n${body}\n)`;
  const found = figuresIn(doc)[0];
  const f = found && readFigure(doc.slice(found.from, found.to), found.source);
  if (!f) throw new Error("no figure");
  return f;
};
/** A grid of one unit per row and column, with every node where it says. */
const geometry = (f: Figure): Geometry => {
  const flow = readFlow(f);
  const at = (n: number) => Array.from({ length: 21 }, (_, i) => (i - 10) * n);
  const nodes = flow.nodes.map((n) => ({
    uv: n.uv,
    pos: [n.uv?.[0] ?? 0, -(n.uv?.[1] ?? 0)] as XY,
    low: [-0.3, -0.2] as XY,
    high: [0.3, 0.2] as XY,
  }));
  return {
    unit: 28.35,
    terminals: {},
    matrix: [1, 0, 0, 1, 0, 0],
    nodes,
    grid: { u: -10, v: -10, x: at(1), y: at(-1) },
    items: Object.fromEntries(
      f.items.map((i) => {
        const k = flow.nodes.findIndex((n) => n.item.i === i.i);
        return [
          i.i,
          {
            points: [],
            matrix: [1, 0, 0, 1, 0, 0],
            paths: [],
            box: [
              [0, 0],
              [1, 1],
            ],
            nodes: k < 0 ? [0, 0] : [k, k + 1],
          },
        ];
      }),
    ),
  };
};
const canvas = (body: string) => {
  const f = open(body);
  const c = flowCanvas(f, geometry(f));
  return {
    c,
    after: (change: { edits: never[] | unknown[] } | null) =>
      apply(f.text, (change?.edits ?? []) as never)
        .split("\n")
        .slice(1, -1)
        .join("\n"),
  };
};

test("knows where edges go, however they say it", () => {
  const f = open(`  node((0, 0), [A], name: <a>),
  edge("->"),
  node((1, 0), <b>, [B]),
  edge(<a>, <b>, "-|>", $f$, bend: 20deg),
  edge((0, 0), "->", "r,d", [x]),
  edge("l", "=>"),
  edge((0, 0), [again], "--|>", loop: top),
  edge(<a>, (5, 5), "hook->", "dashed"),`);
  const flow = readFlow(f);
  const at = flow.edges.map((e) =>
    spots(flow, e, (n) => n.uv).map((s) => s.node?.name ?? s.node?.uv ?? s.uv),
  );
  expect(at).toEqual([
    ["a", "b"],
    ["a", "b"],
    ["a", "b", [1, 1]],
    ["b", "a"],
    ["a"],
    ["a", [5, 5]],
  ]);
  expect(flow.edges.map(readMarks)).toEqual([
    { start: "", line: "-", end: ">" },
    { start: "", line: "-", end: "|>" },
    { start: "", line: "-", end: ">" },
    { start: "", line: "=", end: ">" },
    { start: "", line: "--", end: "|>" },
    { start: "hook", line: "--", end: ">" },
  ]);
});

test("moving a box keeps its arrows", () => {
  const { c, after } = canvas(`  node((0, 0), [A]),
  edge("->"),
  node((1, 0), [B], name: <b>), // stays
  edge(<b>, "r", "->"),`);
  expect(after(c.move([0], [0, 0], [0, -2], false).change)).toBe(`  node((0, 2), [A], name: <n1>),
  edge(<n1>, (1, 0), "->"),
  node((1, 0), [B], name: <b>), // stays
  edge(<b>, "r", "->"),`);
  expect(after(c.move([2], [1, 0], [1, -1.4], false).change)).toBe(`  node((0, 0), [A], name: <n1>),
  edge(<n1>, (1, 1.5), "->"),
  node((1, 1.5), [B], name: <b>), // stays
  edge(<b>, (2, 0), "->"),`);
  expect(c.move([0], [0, 0], [0.1, 0], false).change).toBeNull();
});

test("adds connected boxes and arrows", () => {
  const { c, after } = canvas(`  node((0, 0), [A], shape: "diamond"),
  node((0, 1), [B], name: <n1>),`);
  expect(after(c.press(0, "right"))).toBe(`  node((0, 0), [A], shape: "diamond", name: <n3>),
  node((0, 1), [B], name: <n1>),
  node((1, 0), [Step], corner-radius: 2pt, name: <n2>),
  edge(<n3>, <n2>, "-|>"),`);
});

test("removing a box takes its arrows along", () => {
  const { c, after } = canvas(`  node((0, 0), [A], name: <a>),
  edge("->"),
  node((1, 0), [B], name: <b>),
  edge(<b>, (4, 4), "->"),`);
  expect(after(c.remove([0]))).toBe(`  node((1, 0), [B], name: <b>),
  edge(<b>, (4, 4), "->"),`);
});

test("changes arrowheads, lines and labels", () => {
  const edge = (f: Figure) => {
    const e = f.items[0] && readEdge(f.items[0]);
    if (!e) throw new Error("no edge");
    return e;
  };
  const change = (code: string, marks: Parameters<typeof setMarks>[2]) => {
    const f = open(`  ${code},`);
    const e = edge(f);
    const out = apply(f.text, setMarks(f.text, e, marks));
    return out.split("\n")[1]?.trim().slice(0, -1);
  };
  const to = { start: "", line: "--", end: "hollow" };
  expect(change('edge(<a>, <b>, "->")', to)).toBe('edge(<a>, <b>, "--hollow", mark-scale: 180%)');
  expect(change('edge(<a>, <b>, "->", "dashed", bend: 1deg)', { ...to, end: ">", line: "-" })).toBe(
    'edge(<a>, <b>, "->", bend: 1deg)',
  );
  const diamond = change('edge(<a>, <b>, "->", [x])', { start: "diamond*", line: "-", end: "" });
  expect(diamond).toBe(
    'edge(<a>, <b>, [x], marks: ((inherit: "diamond", fill: black), none), mark-scale: 180%)',
  );
  expect(change(diamond ?? "", { start: "", line: "-", end: ">" })).toBe(
    'edge(<a>, <b>, "->", [x])',
  );
  expect(change("edge(<a>, <b>)", { start: "|>", line: "-", end: "|>" })).toBe(
    'edge(<a>, <b>, "<|-|>")',
  );
  const f = open('  edge(<a>, <b>, "->", [x]),');
  const e = edge(f);
  expect(apply(f.text, setEdgeLabel(f.text, e, "") ?? [])).toContain('edge(<a>, <b>, "->"),');
  expect(apply(f.text, setEdgeLabel(f.text, e, "$y$") ?? [])).toContain('"->", $y$),');
});

test("class boxes survive a round trip", () => {
  const box = {
    stereotype: "interface",
    name: "Shape_2<T>",
    members: ['- a: List<Int>\n# b: String = "x"', "+ area(): Float"],
  };
  const f = open(`  node((0, 0), ${classCode(box)}),`);
  expect(readClass(readFlow(f).nodes[0]?.body ?? null)).toEqual(box);
  expect(readClass(readFlow(open("  node((0, 0), [A]),")).nodes[0]?.body ?? null)).toBeNull();
});
