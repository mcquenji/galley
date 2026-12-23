import {
  type Arg,
  type Call,
  digits,
  dropArgs,
  type Edit,
  named,
  number,
  point,
  positional,
  quote,
  setArg,
  type Value,
} from "./code";
import { css, readStroke } from "./colors";
import type { Figure, Item } from "./figure";
import {
  box,
  type Canvas,
  circle,
  distance,
  type Gesture,
  type Handle,
  line,
  NOTHING,
  same,
  sub,
} from "./kind";
import {
  appended,
  endMatrix,
  insertAfter,
  isCoordinate,
  matrixOf,
  type Place,
  type Placing,
  readPlace,
  removeItems,
  resolved,
  setPlace,
  shiftBy,
  shiftItems,
  snapper,
  splice,
  toLocal,
  toWorld,
} from "./places";
import type { Geometry, Path, XY } from "./probe";

/** Shapes of CeTZ: how many coordinates they begin with. */
const PLACES: Record<string, number> = {
  line: 99,
  hobby: 99,
  catmull: 99,
  rect: 2,
  grid: 2,
  mark: 2,
  circle: 2,
  "circle-through": 3,
  arc: 1,
  "arc-through": 3,
  bezier: 4,
  "bezier-through": 3,
  content: 1,
  polygon: 1,
  "n-star": 1,
  angle: 3,
  "right-angle": 3,
};
/** Lines through any number of places. */
export const FREE = new Set(["line", "hobby", "catmull"]);

export function placesOf(item: Item): Place[] {
  const { call, fn } = item;
  const max = PLACES[fn];
  if (!call || !max) return [];
  const free = positional(call);
  const count = fn === "content" ? Math.max(1, free.length - 1) : max;
  const end = free.findIndex((a, k) => k >= count || !isCoordinate(a));
  return free.slice(0, end < 0 ? free.length : end).map(readPlace);
}
export const isClosed = (item: Item) => named(item.call as Call, "close")?.code === "true";
/** The text of a label. */
export const textOf = (item: Item): Arg | null =>
  item.fn === "content" && item.call ? (positional(item.call).at(-1) ?? null) : null;

// ── Arrowheads ───────────────────────────────────────────────────────────

export const HEADS: Record<string, string> = {
  "": "None",
  ">*": "Filled",
  ">": "Hollow",
  straight: "Open",
  ">>*": "Pointed",
  "|": "Bar",
  "o*": "Dot",
  o: "Circle",
  "<>*": "Filled diamond",
  "<>": "Diamond",
  x: "Cross",
};
export interface Heads {
  start: string;
  end: string;
}
export function readHeads(call: Call): Heads | null {
  const v = named(call, "mark");
  if (!v) return { start: "", end: "" };
  if (v.type !== "dict") return null;
  const { start, end, symbol, fill, ...rest } = v.entries;
  if (Object.keys(rest).length) return null;
  const read = (x: Value | undefined): string | null => {
    if (!x || (x.type === "word" && x.value === "none")) return "";
    if (x.type === "string") return x.value + (fill && fill.code !== "none" ? "*" : "");
    if (x.type !== "dict" || fill) return null;
    const { symbol: s, fill: f, ...more } = x.entries;
    if (s?.type !== "string" || Object.keys(more).length) return null;
    return s.value + (f && f.code !== "none" ? "*" : "");
  };
  const heads = { start: read(start ?? symbol), end: read(end ?? symbol) };
  const known = (h: string | null): h is string => h !== null && h in HEADS;
  const { start: a, end: b } = heads;
  return known(a) && known(b) ? { start: a, end: b } : null;
}
/** Heads are filled with the color of the line. */
export function headsCode({ start, end }: Heads, color: string): string | null {
  const both = [start, end].filter(Boolean);
  if (!both.length) return null;
  const filled = both.filter((h) => h.endsWith("*")).length;
  const bare = (h: string) => quote(h.replace(/\*$/, ""));
  const mixed = filled > 0 && filled < both.length;
  const one = (h: string) =>
    mixed && h.endsWith("*") ? `(symbol: ${bare(h)}, fill: ${color})` : bare(h);
  const parts = [start && `start: ${one(start)}`, end && `end: ${one(end)}`];
  if (filled && !mixed) parts.push(`fill: ${color}`);
  return `(${parts.filter(Boolean).join(", ")})`;
}
export function lineColor(call: Call): string {
  const s = readStroke(named(call, "stroke"));
  return s && s !== "own" && s.paint ? s.paint : "black";
}

// ── The canvas ───────────────────────────────────────────────────────────

/** How shapes are called in this figure: `line`, `draw.line`, `cetz.draw.line`. */
function prefix(f: Figure): { draw: string; before?: string } {
  if (f.setup.some((s) => /^import\s+(?:[\w-]+\.)*draw\s*:\s*\*/.test(s.code))) return { draw: "" };
  const known = f.items.find((i) => i.call && PLACES[i.fn])?.call?.callee;
  if (known) return { draw: known.slice(0, known.lastIndexOf(".") + 1) };
  const { module, names, version } = f.source;
  if (module) return { draw: `${module}.draw.` };
  const own = names === "*" ? "draw" : Object.entries(names).find(([, n]) => n === "draw")?.[0];
  return own
    ? { draw: `${own}.` }
    : { draw: "cetz.draw.", before: `import "@preview/cetz:${version}"` };
}
function anglePrefix(f: Figure): { angle: string; before?: string } {
  const { module, names, version } = f.source;
  if (module) return { angle: `${module}.angle.` };
  const own = names === "*" ? "angle" : Object.entries(names).find(([, n]) => n === "angle")?.[0];
  if (own) return { angle: `${own}.` };
  const code = `import "@preview/cetz:${version}": angle`;
  return { angle: "angle.", ...(f.setup.some((s) => s.code === code) ? {} : { before: code }) };
}

/** A smooth line through places, close to what Typst draws. */
export function smooth(p: XY[], closed = false): Path {
  const at = (k: number): XY =>
    (closed ? p[(k + p.length) % p.length] : p[Math.max(0, Math.min(p.length - 1, k))]) ?? [0, 0];
  const out: Path[2] = [];
  for (let k = 0; k < p.length - (closed ? 0 : 1); k++) {
    const [a, b, c, d] = [at(k - 1), at(k), at(k + 1), at(k + 2)];
    out.push([
      "c",
      [b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6],
      [c[0] - (d[0] - b[0]) / 6, c[1] - (d[1] - b[1]) / 6],
      c,
    ]);
  }
  return [at(0), closed, out];
}
/** The circle through three places. */
export function around(a: XY, b: XY, c: XY): { center: XY; r: number } | null {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-6) return null;
  const q = (p: XY) => p[0] ** 2 + p[1] ** 2;
  const center: XY = [
    (q(a) * (b[1] - c[1]) + q(b) * (c[1] - a[1]) + q(c) * (a[1] - b[1])) / d,
    (q(a) * (c[0] - b[0]) + q(b) * (a[0] - c[0]) + q(c) * (b[0] - a[0])) / d,
  ];
  return { center, r: distance(center, a) };
}
export function arcPath(center: XY, r: number, from: number, to: number): Path {
  const n = Math.max(2, Math.ceil(Math.abs(to - from) / 0.2));
  const at = (k: number): XY => {
    const t = from + ((to - from) * k) / n;
    return [center[0] + r * Math.cos(t), center[1] + r * Math.sin(t)];
  };
  return line(...Array.from({ length: n + 1 }, (_, k) => at(k)));
}
function arcThrough(a: XY, b: XY, c: XY): Path {
  const o = around(a, b, c);
  if (!o) return line(a, b, c);
  const angle = (p: XY) => Math.atan2(p[1] - o.center[1], p[0] - o.center[0]);
  const turn = (t: number) => ((t % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const [s, m, e] = [angle(a), turn(angle(b) - angle(a)), turn(angle(c) - angle(a))];
  return arcPath(o.center, o.r, s, m < e ? s + e : s + e - 2 * Math.PI);
}
export function ngon(center: XY, sides: number, r: number, angle = 0): Path {
  const at = (k: number): XY => {
    const t = angle + (2 * Math.PI * k) / sides;
    return [center[0] + r * Math.cos(t), center[1] + r * Math.sin(t)];
  };
  const all = Array.from({ length: Math.min(60, Math.max(3, sides)) }, (_, k) => at(k));
  return [all[0] ?? center, true, all.slice(1).map((p) => ["l", p])];
}
const oval = ([x, y]: XY, rx: number, ry: number): Path => {
  const [start, closed, segments] = circle([0, 0], 1);
  const at = ([u, v]: XY): XY => [x + u * rx, y + v * ry];
  return [at(start), closed, segments.map(([k, ...p]) => [k, ...p.map(at)])];
};

/** Radii of a circle, or null if they are not plain numbers. */
export function radii(call: Call): [number, number] | null {
  const v = named(call, "radius");
  if (!v) return [1, 1];
  if (v.type === "array") {
    const [a, b] = v.items.map((x) => number(x));
    return a != null && b != null ? [a, b] : null;
  }
  const r = number(v);
  return r === null ? null : [r, r];
}

/** An item's outline with its places somewhere else, in its own coordinates. */
function outlineOf(item: Item, p: XY[]): Path[] {
  const [a = [0, 0], b, c, d] = p;
  const call = item.call as Call;
  switch (item.fn) {
    case "line":
      return isClosed(item) ? [[a, true, p.slice(1).map((q) => ["l", q])]] : [line(...p)];
    case "hobby":
    case "catmull":
      return [smooth(p, isClosed(item))];
    case "rect":
    case "grid":
      return b ? [box(a, b)] : [];
    case "circle": {
      if (b) return [circle(a, distance(a, b))];
      const r = radii(call);
      return r ? [oval(a, ...r)] : [];
    }
    case "circle-through": {
      const o = b && c && around(a, b, c);
      return o ? [circle(o.center, o.r)] : [line(...p)];
    }
    case "arc-through":
      return b && c ? [arcThrough(a, b, c)] : [];
    case "bezier":
      return b && c ? [[a, false, [["c", at23(a, c), at23(d ?? b, d ?? c), b]]]] : [];
    case "bezier-through":
      return c && b ? [smooth([a, b, c])] : [];
    case "angle":
    case "right-angle":
      return b && c ? [line(b, a, c)] : [];
    default:
      return p.length > 1 ? [line(...p)] : [];
  }
  // With one control point, the curve is a quadratic one.
  function at23(from: XY, to: XY): XY {
    return d ? to : [from[0] + ((to[0] - from[0]) * 2) / 3, from[1] + ((to[1] - from[1]) * 2) / 3];
  }
}

/** Fewer places for a line drawn by hand. */
export function simplify(p: XY[], reach: number): XY[] {
  const [a, b] = [p[0], p.at(-1)];
  if (!a || !b || p.length < 3) return p;
  const size = distance(a, b);
  let far = 0;
  let at = 0;
  p.forEach((q, k) => {
    const d = size
      ? Math.abs((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0])) / size
      : distance(a, q);
    if (d > far) [far, at] = [d, k];
  });
  return far < reach
    ? [a, b]
    : [...simplify(p.slice(0, at + 1), reach).slice(0, -1), ...simplify(p.slice(at), reach)];
}

/** What the tools add, given places in the figure's coordinates. Null if that would be nothing. */
type Draws = (p: XY[], call: { draw: string; angle: string }) => string[] | null;
const ARROW = 'mark: (end: ">", fill: black)';
const flat = (a: XY, b: XY) => Math.abs(a[0] - b[0]) < 1e-3 || Math.abs(a[1] - b[1]) < 1e-3;
const list = (p: XY[]) => p.map(point).join(", ");
const DRAWS: Record<string, Draws> = {
  line: (p, { draw }) => [`${draw}line(${list(p)})`],
  arrow: (p, { draw }) => [`${draw}line(${list(p)}, ${ARROW})`],
  lines: (p, { draw }) => [`${draw}line(${list(p)})`],
  polygon: (p, { draw }) => (p.length < 3 ? null : [`${draw}line(${list(p)}, close: true)`]),
  curve: (p, { draw }) => [`${draw}catmull(${list(p)})`],
  pen: (p, { draw }) => {
    const few = simplify(p, 0.04).map(
      (q): XY => [Number(q[0].toFixed(2)), Number(q[1].toFixed(2))],
    );
    return few.length < 2 || same(few[0] ?? [0, 0], few[1] ?? [0, 0])
      ? null
      : [`${draw}catmull(${list(few)})`];
  },
  bezier: ([a = [0, 0], b = [0, 0]], { draw }) => {
    const [dx, dy] = sub(b, a);
    const c: XY = [a[0] + dx / 3 - dy / 3, a[1] + dy / 3 + dx / 3];
    const d: XY = [b[0] - dx / 3 - dy / 3, b[1] - dy / 3 + dx / 3];
    return [`${draw}bezier(${list([a, b, c, d])})`];
  },
  arc: ([a = [0, 0], b = [0, 0], c = [0, 0]], { draw }) =>
    around(a, b, c) ? [`${draw}arc-through(${list([a, b, c])})`] : null,
  rect: ([a = [0, 0], b = [0, 0]], { draw }) =>
    flat(a, b) ? null : [`${draw}rect(${list([a, b])})`],
  circle: ([a = [0, 0], b = [0, 0]], { draw }) => [
    `${draw}circle(${point(a)}, radius: ${digits(distance(a, b))})`,
  ],
  ellipse: ([a = [0, 0], b = [0, 0]], { draw }) =>
    flat(a, b)
      ? null
      : [
          `${draw}circle(${point([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])}, radius: ${point([
            Math.abs(a[0] - b[0]) / 2,
            Math.abs(a[1] - b[1]) / 2,
          ])})`,
        ],
  dot: ([a = [0, 0]], { draw }) => [`${draw}circle(${point(a)}, radius: 0.06, fill: black)`],
  text: ([a = [0, 0]], { draw }) => [`${draw}content(${point(a)}, [Text])`],
  formula: ([a = [0, 0]], { draw }) => [`${draw}content(${point(a)}, $x$)`],
  grid: ([a = [0, 0], b = [0, 0]], { draw }) =>
    flat(a, b)
      ? null
      : [
          `${draw}grid(${list([
            [Math.min(a[0], b[0]), Math.min(a[1], b[1])],
            [Math.max(a[0], b[0]), Math.max(a[1], b[1])],
          ])}, step: 0.5, stroke: 0.4pt + gray)`,
        ],
  axes: ([a = [0, 0], b = [0, 0]], { draw }) => {
    if (flat(a, b)) return null;
    const back = (d: number) => -Math.sign(d) * 0.5;
    const [sx, sy] = [back(b[0] - a[0]), back(b[1] - a[1])];
    return [
      `${draw}line(${list([
        [a[0] + sx, a[1]],
        [b[0], a[1]],
      ])}, ${ARROW})`,
      `${draw}line(${list([
        [a[0], a[1] + sy],
        [a[0], b[1]],
      ])}, ${ARROW})`,
      `${draw}content(${point([b[0], a[1] + sy / 2])}, $x$)`,
      `${draw}content(${point([a[0] + sx / 2, b[1]])}, $y$)`,
    ];
  },
  angle: ([o = [0, 0], a = [0, 0], b = [0, 0]], { angle }) => {
    if (same(o, a) || same(o, b) || same(a, b)) return null;
    const turn = Math.atan2(b[1] - o[1], b[0] - o[0]) - Math.atan2(a[1] - o[1], a[0] - o[0]);
    // It is drawn counterclockwise.
    const [p, q] = (turn + 4 * Math.PI) % (2 * Math.PI) < Math.PI ? [a, b] : [b, a];
    return [`${angle}angle(${list([o, p, q])}, label: $alpha$, radius: 0.8)`];
  },
};

function toolSketch(tool: string, p: XY[]): Path[] {
  const [a = [0, 0], b, c] = p;
  if (!b) {
    if (tool === "text" || tool === "formula")
      return [box([a[0] - 0.4, a[1] - 0.2], [a[0] + 0.4, a[1] + 0.2])];
    return tool === "dot" ? [circle(a, 0.06)] : [];
  }
  if (tool === "rect" || tool === "grid") return [box(a, b)];
  if (tool === "circle") return [circle(a, distance(a, b))];
  if (tool === "ellipse")
    return [
      oval(
        [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
        Math.abs(a[0] - b[0]) / 2,
        Math.abs(a[1] - b[1]) / 2,
      ),
    ];
  if (tool === "curve") return [smooth(p)];
  if (tool === "polygon") return [[a, p.length > 2, p.slice(1).map((q) => ["l", q])]];
  if (tool === "arc" && c) return [arcThrough(a, b, c)];
  if (tool === "angle") return [c ? line(b, a, c) : line(a, b)];
  if (tool === "axes") return [line([b[0], a[1]], a, [a[0], b[1]])];
  return [line(...p)];
}

export function drawCanvas(figure: Figure, geometry: Geometry): Canvas {
  const x: Placing = { figure, geometry, placesOf };
  const { text } = figure;
  const snap = snapper(x);
  const itemOf = (i: number) => {
    const item = figure.items[i];
    if (!item?.call || !geometry.items[i]) return null;
    const places = placesOf(item);
    const at = resolved(x, i);
    return { item, call: item.call, places, at, m: matrixOf(geometry, i) };
  };
  const movable = (i: number) => {
    const s = itemOf(i);
    return s?.places.some((p) => p.kind === "abs") ?? false;
  };
  const world = (paths: Path[], m: Parameters<typeof toWorld>[0]): Path[] =>
    paths.map(([start, closed, segments]) => [
      toWorld(m, start),
      closed,
      segments.map(([k, ...p]) => [k, ...p.map((q) => toWorld(m, q))]),
    ]);

  return {
    figure,
    geometry,
    guides: { step: 0.5 },
    selectable: (i) => Boolean(geometry.items[i]?.box),
    snap,
    aids: (i) => {
      const s = itemOf(i);
      if (s?.item.fn !== "bezier") return [];
      const [a, b, c, d] = s.at;
      return a && b && c ? [line(a, c), line(b, d ?? c)] : [];
    },
    handles: (i) => {
      const s = itemOf(i);
      if (!s) return [];
      const { fn } = s.item;
      // The place of a text is changed by moving the text.
      if (fn === "content" && s.places.length === 1)
        return s.places[0]?.kind === "fixed" && s.at[0]
          ? [{ id: "p0", at: s.at[0], look: "fixed", label: "Fixed to something else" }]
          : [];
      const out: Handle[] = s.places.flatMap((p, k) => {
        const at = s.at[k];
        return at
          ? [
              {
                id: `p${k}`,
                at,
                look: p.kind === "fixed" ? ("fixed" as const) : ("point" as const),
                label: `Point ${k + 1}`,
              },
            ]
          : [];
      });
      const [a, b] = s.places;
      if ((fn === "rect" || fn === "grid") && a?.kind === "abs" && b?.kind === "abs") {
        const [p, q] = [toLocal(s.m, s.at[0] ?? [0, 0]), toLocal(s.m, s.at[1] ?? [0, 0])];
        out.push(
          { id: "c0", at: toWorld(s.m, [p[0], q[1]]), look: "point", label: "Corner" },
          { id: "c1", at: toWorld(s.m, [q[0], p[1]]), look: "point", label: "Corner" },
        );
      }
      if (fn === "circle" && s.places.length === 1 && s.at[0]) {
        const r = radii(s.call);
        const o = toLocal(s.m, s.at[0]);
        if (r)
          out.push({
            id: "rx",
            at: toWorld(s.m, [o[0] + r[0], o[1]]),
            look: "point",
            label: "Radius",
          });
        if (r && named(s.call, "radius")?.type === "array")
          out.push({
            id: "ry",
            at: toWorld(s.m, [o[0], o[1] + r[1]]),
            look: "point",
            label: "Height",
          });
      }
      if (FREE.has(fn) && s.places.length <= 12)
        s.at.forEach((p, k) => {
          const q = s.at[k + 1] ?? (isClosed(s.item) && s.at.length > 2 ? s.at[0] : null);
          if (q && s.places[k + 1]?.kind !== "rel" && distance(p, q) > 0.4)
            out.push({
              id: `m${k}`,
              at: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2],
              look: "bend",
              label: "New point",
            });
        });
      return out;
    },
    move: (items, from, to, free) => {
      const by = shiftBy(from, to, free);
      const able = items.filter(movable);
      if (!able.length) return NOTHING;
      const edits = by[0] || by[1] ? shiftItems(x, able, by) : [];
      return {
        shift: by,
        change: edits.length ? { edits, select: items } : null,
      };
    },
    nudge: (items, dx, dy, fine) => {
      const k = fine ? 0.05 : 0.25;
      const edits = shiftItems(x, items, [dx * k, dy * k]);
      return edits.length ? { edits, select: items } : null;
    },
    press: () => null,
    drag: (i, handle, to, free): Gesture => {
      const s = itemOf(i);
      if (!s) return NOTHING;
      const k = Number(handle.slice(1));
      const here = s.at.map((p) => toLocal(s.m, p));
      const old = handle.startsWith("p") ? s.at[k] : undefined;
      const target = toLocal(s.m, snap(to, free, old));
      const done = (edits: Edit[], next: XY[], item = s.item): Gesture => ({
        paths: world(outlineOf(item, next), s.m),
        change: edits.length ? { edits, select: [i] } : null,
      });
      if (handle[0] === "m") {
        const next = [...here.slice(0, k + 1), target, ...here.slice(k + 1)];
        return done(insertAfter(s.places, k, target), next);
      }
      if (handle === "rx" || handle === "ry") {
        const [o = [0, 0]] = here;
        const size = Math.max(
          0.05,
          Math.abs(handle === "rx" ? target[0] - o[0] : target[1] - o[1]),
        );
        const r = radii(s.call) ?? [1, 1];
        const round = named(s.call, "radius")?.type !== "array";
        const rr: XY = handle === "rx" ? [size, round ? size : r[1]] : [r[0], size];
        return {
          paths: world([oval(o, ...rr)], s.m),
          change: {
            edits: setArg(text, s.call, "radius", round ? digits(size) : point(rr)),
            select: [i],
          },
        };
      }
      if (handle[0] === "c") {
        const [a = [0, 0], b = [0, 0]] = here;
        const next: [XY, XY] =
          handle === "c0"
            ? [
                [target[0], a[1]],
                [b[0], target[1]],
              ]
            : [
                [a[0], target[1]],
                [target[0], b[1]],
              ];
        return done(
          [...setPlace(s.places, 0, next[0], a), ...setPlace(s.places, 1, next[1], b)],
          next,
        );
      }
      const from = here[k];
      if (!from) return NOTHING;
      const next = here.map((p, n) => (n === k ? target : p));
      if (s.item.fn === "circle" && k === 0 && s.places.length === 1)
        return done(setPlace(s.places, k, target, from), next);
      return done(setPlace(s.places, k, target, from), next);
    },
    place: (tool, places, free) => {
      const draws = DRAWS[tool];
      if (!draws) return NOTHING;
      const pen = tool === "pen";
      const at = places.map((p) => (pen ? p : snap(p, free)));
      // A click twice on the same place is not a line.
      const list = pen ? at : at.filter((p, k) => !k || !same(p, at[k - 1] ?? [0, 0]));
      const paths = toolSketch(tool, list);
      const wanted = { dot: 1, text: 1, formula: 1, arc: 3, angle: 3 }[tool] ?? 2;
      if (list.length < wanted) return { paths, change: null };
      const { draw, before: a } = prefix(figure);
      const { angle, before: b } = anglePrefix(figure);
      const m = endMatrix(geometry);
      const codes = draws(
        list.map((p) => toLocal(m, p)),
        { draw, angle },
      );
      const before = tool === "angle" ? b : a;
      return { paths, change: codes ? appended(figure, codes, before) : null };
    },
    remove: (items) => removeItems(x, items),
    duplicate: (items) => {
      const by: XY = [0.5, -0.5];
      const codes = items.flatMap((i) => {
        const item = figure.items[i];
        if (!item?.call) return [];
        const name = item.call.args.filter((a) => a.name === "name");
        return [splice(item, [...shiftItems(x, [i], by), ...dropArgs(text, item.call, name)])];
      });
      return codes.length ? appended(figure, codes) : null;
    },
  };
}

export const NAMES: Record<string, string> = {
  line: "Line",
  hobby: "Curve",
  catmull: "Curve",
  bezier: "Curve",
  "bezier-through": "Curve",
  rect: "Rectangle",
  circle: "Circle",
  "circle-through": "Circle",
  arc: "Arc",
  "arc-through": "Arc",
  content: "Text",
  grid: "Grid",
  polygon: "Polygon",
  "n-star": "Star",
  angle: "Angle",
  "right-angle": "Right angle",
  mark: "Arrowhead",
  group: "Group",
};
export const drawName = (item: Item) =>
  item.fn === "line" && named(item.call as Call, "mark") ? "Arrow" : (NAMES[item.fn] ?? "Code");

export const knownColor = (v: Value | undefined) =>
  !v || v.code === "none" ? null : css(v.code) ? v.code : "own";
