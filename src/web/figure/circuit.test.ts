import { expect, test } from "vitest";
import {
  circuitCanvas,
  flip,
  noteCode,
  placesOf,
  readNote,
  reverse,
  rotate,
  setVariant,
  terminalsOf,
  variantOf,
} from "./circuit";
import { apply, type Edit, named } from "./code";
import { type Figure, figuresIn, readFigure } from "./figure";
import type { Matrix, XY } from "./probe";

function open(body: string, version = "0.6.0"): Figure {
  const src = `#import "@preview/zap:${version}"\n#zap.circuit({\n  import zap: *\n${body}\n})`;
  const found = figuresIn(src)[0];
  const f = found && readFigure(src.slice(found.from, found.to), found.source);
  if (!f) throw new Error("unreadable");
  return f;
}
/** Transistors have their pins half a unit away from their middle. */
const PINS: Record<string, XY> = { b: [-0.5, 0], c: [0.5, 0.5], e: [0.5, -0.5] };
function canvas(body: string) {
  const f = open(body);
  const matrix: Matrix = [1, 0, 0, 1, 0, 0];
  const terminals: Record<string, Record<string, XY>> = {};
  for (const item of f.items)
    if (item.fn === "npn") {
      const [x = 0, y = 0] = placesOf(item)[0]?.at ?? [];
      const name = /"(.+?)"/.exec(item.code)?.[1] ?? "";
      terminals[name] = Object.fromEntries(
        Object.entries(PINS).map(([k, [u, v]]) => [k, [x + u, y + v] as XY]),
      );
    }
  const items = Object.fromEntries(
    f.items.map((item) => [
      item.i,
      {
        points: placesOf(item).map((p): XY => {
          const [, name = "", pin = ""] = /^"(\w+)\.(\w+)"$/.exec(p.arg.value.code) ?? [];
          return p.at ?? terminals[name]?.[pin] ?? [9, 9];
        }),
        matrix,
        paths: [],
        box: null,
        nodes: [null, null] as [null, null],
      },
    ]),
  );
  const c = circuitCanvas(f, { unit: 28.35, terminals, matrix, items });
  const after = (change: { edits: Edit[] } | null) =>
    apply(f.text, change?.edits ?? [])
      .split("\n")
      .slice(2, -1)
      .map((l) => l.trim())
      .join("\n");
  return { f, c, after };
}
const all = (...lines: string[]) => lines.join("\n");

test("wires and parts stay connected when something moves", () => {
  const { c, after } = canvas(
    all('resistor("r1", (0, 0), (2, 0))', "wire((2, 0), (4, 0))", 'node("n1", (0, 0))'),
  );
  expect(after(c.move([0], [1, 0], [1, 1], false).change)).toBe(
    all('resistor("r1", (0, 1), (2, 1))', "swire((2, 1), (4, 0))", 'node("n1", (0, 1))'),
  );
  // With Alt, it is taken out.
  expect(after(c.move([0], [1, 0], [1, 1], true).change)).toBe(
    all('resistor("r1", (0, 1), (2, 1))', "wire((2, 0), (4, 0))", 'node("n1", (0, 0))'),
  );
});

test("corners give way", () => {
  const { c, after } = canvas(
    all('resistor("r1", (0, 0), (2, 0))', "wire((2, 0), (3, 0), (3, 2))"),
  );
  expect(after(c.move([0], [0, 0], [0, 1], false).change)).toBe(
    all('resistor("r1", (0, 1), (2, 1))', "wire((2, 1), (3, 1), (3, 2))"),
  );
});

test("a wire at a pin gets a corner when the part moves", () => {
  const { c, after } = canvas(all('npn("q1", (1, 0))', 'wire((-2, 0), "q1.b")'));
  expect(after(c.move([0], [0, 0], [0, 1], false).change)).toBe(
    all('npn("q1", (1, 1))', 'swire((-2, 0), "q1.b")'),
  );
});

test("wires find the pins, and can be pulled from them", () => {
  const { c, after } = canvas(all('npn("q1", (1, 0))', 'npn("q2", (5, 3))'));
  expect(after(c.drag(0, "wc", [4.4, 3.1], false, null).change)).toContain('swire("q1.c", "q2.b")');
  expect(
    after(
      c.place(
        "wire",
        [
          [1.4, -0.6],
          [1.45, -2.1],
        ],
        false,
        [],
      ).change,
    ),
  ).toContain('wire("q1.e", (1.5, -2))');
  expect(after(c.place("ground", [[1.55, -2]], false, []).change)).toContain(
    'ground("gnd1", (1.5, -2))',
  );
});

test("stretches a part with what hangs on it, but takes a wire off", () => {
  const { c, after } = canvas(all('resistor("r1", (0, 0), (2, 0))', "wire((2, 0), (2, 3))"));
  expect(after(c.drag(0, "p1", [3, 0], false, null).change)).toBe(
    all('resistor("r1", (0, 0), (3, 0))', 'swire((3, 0), (2, 3), axis: "y")'),
  );
  expect(after(c.drag(1, "p0", [3, 0], false, null).change)).toBe(
    all('resistor("r1", (0, 0), (2, 0))', "wire((3, 0), (2, 3))"),
  );
});

test("new parts get free names", () => {
  const { c, after } = canvas('resistor("r1", (0, 0), (2, 0), label: $R_1$)');
  expect(
    after(
      c.place(
        "resistor",
        [
          [0, 1],
          [2, 1],
        ],
        false,
        [],
      ).change,
    ),
  ).toContain('resistor("r2", (0, 1), (2, 1), label: $R_2$)');
  expect(after(c.duplicate([0]))).toContain('resistor("r2", (1, -1), (3, -1), label: $R_2$)');
});

test("removing a part leaves its wires where they are", () => {
  const { c, after } = canvas(all('npn("q1", (1, 0))', 'wire((-2, 0), "q1.b")'));
  expect(after(c.remove([0]))).toBe("wire((-2, 0), (0.5, 0))");
});

test("turns, flips and swaps", () => {
  const f = open('  npn("q1", (1, 0))\n  diode("d1", (0, 0), "q1.b", i: $I$)');
  const [q, d] = f.items;
  if (!q?.call || !d) throw new Error();
  expect(apply(f.text, rotate(f, q.call, -90))).toContain('npn("q1", (1, 0), angle: 270deg)');
  expect(apply(f.text, flip(f.text, q.call))).toContain("scale: (x: 1, y: -1)");
  expect(apply(f.text, reverse(d))).toContain('diode("d1", "q1.b", (0, 0), i: $I$)');
  expect(terminalsOf(f)).toEqual({ q1: ["b", "c", "e"] });
});

test("reads labels in both forms", () => {
  const f = open('  resistor("r1", (0, 0), (1, 0), i: $I$, u: (content: $U$, invert: true))');
  const call = f.items[0]?.call;
  if (!call) throw new Error();
  const [i, u] = [readNote(named(call, "i")), readNote(named(call, "u"))];
  expect(noteCode(i, null, { invert: "true" })).toBe("(content: $I$, invert: true)");
  expect(noteCode(u, "$V$", {})).toBe("(content: $V$, invert: true)");
  expect(noteCode(u, null, { invert: null })).toBe("$U$");
});

test("finds the standard", () => {
  const f = open('  cetz.draw.set-style(zap: (variant: "ieee"))');
  const v = variantOf(f);
  expect(v?.value).toBe("ieee");
  expect(f.text.slice(v?.at.from, v?.at.to)).toBe("ieee");
});

test("uses the older names with zap 0.5", () => {
  const f = open('  npn("q1", (1, 0))', "0.5.0");
  const call = f.items[0]?.call;
  if (!call) throw new Error();
  expect(apply(f.text, rotate(f, call, 90))).toContain('npn("q1", (1, 0), rotate: 90deg)');
  expect(apply(f.text, setVariant(f, "ieee"))).toContain('  set-style(variant: "ieee")\n');
});
