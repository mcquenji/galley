import {
  type Arg,
  type Call,
  dropArgs,
  type Edit,
  named,
  number,
  point,
  positional,
  type Value,
} from "./code";
import { append, type Figure, type Item, prepend, remove } from "./figure";
import { add, type Change, distance, sub } from "./kind";
import type { Geometry, Matrix, XY } from "./probe";

/** Reads and changes the coordinates in drawings made with CeTZ, or with something built on it. */
export interface Place {
  arg: Arg;
  /**
   * "abs": numbers, which can be changed. "rel": numbers counted from the place before.
   * "fixed": hangs on something else, such as the corner of another shape.
   */
  kind: "abs" | "rel" | "fixed";
  /** The numbers, in the item's own coordinates. */
  at: XY | null;
}

const pair = (v: Value | undefined): XY | null => {
  if (v?.type !== "array" || v.items.length !== 2) return null;
  const [a, b] = v.items;
  const x = number(a);
  const y = number(b);
  if (x !== null && y !== null) return [x, y];
  // An angle and a distance.
  const angle = number(a, "deg");
  if (angle === null || y === null) return null;
  const t = (angle * Math.PI) / 180;
  return [y * Math.cos(t), y * Math.sin(t)];
};
export const isCoordinate = ({ value: v }: Arg) =>
  v.type === "array" ||
  v.type === "dict" ||
  v.type === "string" ||
  v.type === "label" ||
  v.type === "other" ||
  (v.type === "word" && !["none", "auto", "true", "false"].includes(v.value));

export function readPlace(arg: Arg): Place {
  const v = arg.value;
  const at = pair(v);
  if (at) return { arg, kind: "abs", at };
  if (v.type === "dict" && Object.keys(v.entries).join() === "rel") {
    const by = pair(v.entries.rel);
    if (by) return { arg, kind: "rel", at: by };
  }
  return { arg, kind: "fixed", at: null };
}

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
export const toWorld = ([a, b, c, d, x, y]: Matrix, [u, v]: XY): XY => [
  a * u + c * v + x,
  b * u + d * v + y,
];
export const toLocal = ([a, b, c, d, x, y]: Matrix, p: XY): XY => {
  const det = a * d - b * c || 1;
  const [u, v] = [p[0] - x, p[1] - y];
  return [(d * u - c * v) / det, (a * v - b * u) / det];
};
export const matrixOf = (g: Geometry, i: number) => g.items[i]?.matrix ?? IDENTITY;
export const endMatrix = (g: Geometry) => g.matrix ?? IDENTITY;
const direction = ([a, b, c, d]: Matrix): Matrix => [a, b, c, d, 0, 0];

/** The step of the grid that places snap to. */
export const STEP = 0.25;
export const roundTo = (p: XY, step: number): XY => [
  Math.round(p[0] / step) * step,
  Math.round(p[1] / step) * step,
];
const step = (free: boolean) => (free ? 0.01 : STEP);

/** Sets one coordinate. The places after it that count from there stay where they are. */
export function setPlace(places: Place[], k: number, to: XY, from: XY): Edit[] {
  const p = places[k];
  if (!p?.at) return [];
  const by = sub(to, from);
  const write = (q: Place, code: string): Edit => {
    const v = q.kind === "rel" && q.arg.value.type === "dict" ? q.arg.value.entries.rel : null;
    const span = v ?? q.arg.value;
    return { from: span.from, to: span.to, insert: code };
  };
  const next = places[k + 1];
  return [
    write(p, point(p.kind === "abs" ? to : add(p.at, by))),
    ...(next?.kind === "rel" && next.at ? [write(next, point(sub(next.at, by)))] : []),
  ];
}

export interface Placing {
  figure: Figure;
  geometry: Geometry;
  placesOf: (item: Item) => Place[];
}

/** Where the places of an item are on the canvas. */
export const resolved = ({ geometry }: Placing, i: number): XY[] => geometry.items[i]?.points ?? [];

/** Shifts everything about these items that is written in numbers. */
export function shiftItems(x: Placing, items: number[], by: XY): Edit[] {
  return items.flatMap((i) => {
    const item = x.figure.items[i];
    if (!item) return [];
    const m = direction(matrixOf(x.geometry, i));
    const d = toLocal(m, by);
    return x
      .placesOf(item)
      .flatMap((p): Edit[] =>
        p.kind === "abs" && p.at
          ? [{ from: p.arg.value.from, to: p.arg.value.to, insert: point(add(p.at, d)) }]
          : [],
      );
  });
}
export const shiftBy = (from: XY, to: XY, free: boolean) => roundTo(sub(to, from), step(free));

/** On the grid, or on a corner or an end that is very close. */
export function snapper(x: Placing) {
  const spots = Object.values(x.geometry.items).flatMap((p) => p.points);
  return (p: XY, free: boolean, except?: XY): XY => {
    if (free) return roundTo(p, 0.01);
    const near = spots
      .filter((s) => !except || distance(s, except) > 1e-3)
      .map((s) => ({ s, d: distance(s, p) }))
      .filter(({ d }) => d < 0.12)
      .sort((a, b) => a.d - b.d)[0];
    return near?.s ?? roundTo(p, STEP);
  };
}

/** What a name in a coordinate refers to: "a" in "a.north". */
const nameIn = (v: Value) =>
  v.type === "string"
    ? (v.value.split(".")[0] ?? "")
    : v.type === "dict" && v.entries.name?.type === "string"
      ? v.entries.name.value
      : null;
export const itemName = (call: Call | null, first = false): string | null => {
  const v = call && (first ? positional(call)[0]?.value : named(call, "name"));
  return v?.type === "string" ? v.value : null;
};

/** Takes items away. What hung on them stays where it is. */
export function removeItems(
  x: Placing,
  items: number[],
  nameOf: (i: Item) => string | null = (i) => itemName(i.call),
): Change {
  const gone = new Set(items.map((i) => x.figure.items[i]).map((i) => i && nameOf(i)));
  gone.delete(null);
  const freed = x.figure.items.flatMap((item): Edit[] => {
    if (items.includes(item.i)) return [];
    const m = matrixOf(x.geometry, item.i);
    return x.placesOf(item).flatMap((p, k) => {
      const at = resolved(x, item.i)[k];
      const name = nameIn(p.arg.value);
      return at && name && gone.has(name)
        ? [{ from: p.arg.value.from, to: p.arg.value.to, insert: point(toLocal(m, at)) }]
        : [];
    });
  });
  return { edits: [...remove(x.figure, items), ...freed], select: [] };
}

/** An item's code with changes inside it. */
export function splice(item: Item, edits: Edit[]) {
  let out = item.code;
  for (const e of [...edits].sort((a, b) => b.from - a.from))
    out = out.slice(0, e.from - item.from) + e.insert + out.slice(e.to - item.from);
  return out;
}

export const appended = (f: Figure, codes: string[], before?: string): Change => ({
  edits: !before
    ? append(f, codes)
    : f.items.length
      ? [...prepend(f, before), ...append(f, codes)]
      : append(f, [before, ...codes]),
  select: codes.map((_, k) => f.items.length + k),
});

/** An added vertex behind the place with this number. */
export const insertAfter = (places: Place[], k: number, at: XY): Edit[] => {
  const p = places[k];
  if (!p) return [];
  const next = places[k + 1];
  const edits: Edit[] = [{ from: p.arg.to, to: p.arg.to, insert: `, ${point(at)}` }];
  return next?.kind === "rel" ? [] : edits;
};
export const dropPlace = (f: Figure, call: Call, places: Place[], k: number): Edit[] => {
  const p = places[k];
  return p && places[k + 1]?.kind !== "rel" ? dropArgs(f.text, call, [p.arg]) : [];
};
