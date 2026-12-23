import {
  type Call,
  type Edit,
  named,
  number,
  point,
  positional,
  quote,
  setArg,
  setArgs,
  type Value,
} from "./code";
import { placesOf as drawnPlaces } from "./draw";
import { type Figure, type Item, prepend } from "./figure";
import {
  add,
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
import outlines from "./outlines.json";
import { type Part, partOf } from "./parts";
import {
  appended,
  endMatrix,
  insertAfter,
  isCoordinate,
  itemName,
  matrixOf,
  type Place,
  type Placing,
  readPlace,
  removeItems,
  resolved,
  roundTo,
  STEP,
  setPlace,
  shiftBy,
  splice,
  toLocal,
} from "./places";
import type { Geometry, Matrix, Path, XY } from "./probe";

export const WIRES = new Set(["wire", "zwire", "swire"]);
interface Outline {
  paths: Path[];
  /** How far the symbol goes from its middle to where the wires begin. */
  reach?: number;
}
const OUTLINES = outlines as unknown as Record<string, Outline>;
export const outlineOf = (fn: string) => OUTLINES[fn] ?? null;

export function placesOf(item: Item): Place[] {
  const { fn, call } = item;
  if (!call) return [];
  const free = positional(call);
  if (WIRES.has(fn)) return free.filter(isCoordinate).map(readPlace);
  if (fn === "node") return free.slice(1, 2).map(readPlace);
  if (/^[nsew]?stub$/.test(fn)) return free.slice(0, 1).map(readPlace);
  if (partOf(fn)) return free.slice(1, 3).map(readPlace);
  return drawnPlaces(item);
}
export const nameOf = (item: Item) =>
  itemName(item.call, item.fn === "node" || partOf(item.fn) !== null) || null;

/** The connections of everything that stands at one place. */
export function terminalsOf(f: Figure): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const item of f.items) {
    const name = nameOf(item);
    const pins = partOf(item.fn)?.pins?.filter((p) => p !== "default");
    if (name && pins?.length && placesOf(item).length === 1) out[name] = pins;
  }
  return out;
}

// ── Wires ────────────────────────────────────────────────────────────────

/** The ways a wire can take, by where it goes first. */
export type Way = "direct" | "x" | "y" | "zx" | "zy";
export function wayOf(item: Item): Way | null {
  const call = item.call as Call;
  const axis = named(call, "axis");
  if (named(call, "ratio") || named(call, "shape")) return null;
  const y = axis?.type === "string" && axis.value === "y";
  if (item.fn === "wire") return "direct";
  return item.fn === "swire" ? (y ? "y" : "x") : y ? "zy" : "zx";
}
export function setWay(src: string, item: Item, way: Way): Edit[] {
  const call = item.call as Call;
  const fn = way === "direct" ? "wire" : way[0] === "z" ? "zwire" : "swire";
  const at = call.from + call.callee.length;
  const start = call.from + call.callee.lastIndexOf(".") + 1;
  return [
    ...(fn === item.fn ? [] : [{ from: start, to: at, insert: fn }]),
    ...setArg(src, call, "axis", way.endsWith("y") ? '"y"' : null),
  ];
}
export function route(way: Way, p: XY[]): XY[] {
  if (way === "direct") return p;
  return p.flatMap((a, k): XY[] => {
    const b = p[k + 1];
    if (!b) return [a];
    const [x, y] = way[0] === "z" ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] : b;
    return way.endsWith("y") ? [a, [a[0], y], [b[0], y]] : [a, [x, a[1]], [x, b[1]]];
  });
}
const level = (a: XY, b: XY) => Math.abs(a[1] - b[1]) < 1e-3;
const upright = (a: XY, b: XY) => Math.abs(a[0] - b[0]) < 1e-3;

// ── Sketches ─────────────────────────────────────────────────────────────

const turned = (paths: Path[], at: XY, angle: number): Path[] => {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const f = ([x, y]: XY): XY => [at[0] + c * x - s * y, at[1] + s * x + c * y];
  return paths.map(([start, closed, segments]) => [
    f(start),
    closed,
    segments.map(([k, ...p]) => [k, ...p.map(f)]),
  ]);
};
export function sketchPart(fn: string, a: XY, b?: XY, angle = 0): Path[] {
  const o = outlineOf(fn) ?? outlineOf(partOf(fn)?.two ? "resistor" : "land");
  if (!o) return [];
  if (!b) return turned(o.paths, a, angle);
  const t = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const m: XY = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const r = o.reach ?? 0;
  const lead: XY = [Math.cos(t) * r, Math.sin(t) * r];
  return [line(a, sub(m, lead)), ...turned(o.paths, m, t), line(add(m, lead), b)];
}

// ── Labels ───────────────────────────────────────────────────────────────

/** What is written beside a component: `$R_1$`, or `(content: $R_1$, anchor: "south")`. */
export interface Note {
  content: Value | null;
  /** The other settings. */
  rest: Record<string, Value>;
}
export function readNote(v: Value | undefined): Note {
  if (v?.type !== "dict") return { content: v ?? null, rest: {} };
  const { content, ...rest } = v.entries;
  return { content: content ?? null, rest };
}
/** Changes one setting of a note. The short form is used as long as nothing is special. */
export function noteCode(note: Note, content: string | null, set: Record<string, string | null>) {
  const text = content ?? note.content?.code ?? null;
  if (text === null) return null;
  const rest = Object.entries(note.rest)
    .filter(([k]) => !(k in set))
    .map(([k, v]) => `${k}: ${v.code}`);
  for (const [k, v] of Object.entries(set)) if (v !== null) rest.push(`${k}: ${v}`);
  return rest.length ? `(content: ${text}, ${rest.join(", ")})` : text;
}

// ── The canvas ───────────────────────────────────────────────────────────

export function prefix(f: Figure): { zap: string; draw: string; before?: string } {
  if (f.source.names === "*" || f.setup.some((s) => /^import\s+[\w-]+\s*:\s*\*/.test(s.code)))
    return { zap: "", draw: "cetz.draw." };
  const known = f.items.find((i) => i.call && partOf(i.fn))?.call?.callee;
  const { module, version } = f.source;
  const zap = known ? known.slice(0, known.lastIndexOf(".") + 1) : module && `${module}.`;
  if (module) return { zap: zap ?? "", draw: `${module}.cetz.draw.` };
  const before = `import "@preview/zap:${version}": *`;
  return { zap: "", draw: "cetz.draw.", before };
}
function freeName(f: Figure, stem: string, used: string[] = []) {
  for (let n = 1; ; n++) {
    const name = `${stem}${n}`;
    if (!f.text.includes(`"${name}"`) && !f.text.includes(`"${name}.`) && !used.includes(name))
      return name;
  }
}
/** `$R_1$`, with the number of its name. */
const labelFor = (part: Part, name: string) =>
  part.symbol ? [`label: $${part.symbol}_${name.replace(/^\D+/, "")}$`] : [];

interface Aim {
  at: XY;
  /** The connection it is on, as code. */
  pin: string | null;
}

export function circuitCanvas(figure: Figure, geometry: Geometry): Canvas {
  const x: Placing = { figure, geometry, placesOf };
  const { text } = figure;
  const pins = Object.entries(geometry.terminals).flatMap(([name, all]) =>
    Object.entries(all).map(([pin, at]) => ({ at, pin: quote(`${name}.${pin}`) })),
  );
  const spots: Aim[] = [
    ...pins,
    ...figure.items.flatMap((i) => resolved(x, i.i).map((at) => ({ at, pin: null }))),
  ];
  const aim = (p: XY, free: boolean, except?: XY): Aim => {
    if (free) return { at: roundTo(p, 0.01), pin: null };
    const near = spots
      .filter((s) => !except || !same(s.at, except))
      .map((s) => ({ ...s, d: distance(s.at, p) - (s.pin ? 0.02 : 0) }))
      .filter(({ d }) => d < 0.2)
      .sort((a, b) => a.d - b.d)[0];
    if (near) return { at: near.at, pin: near.pin };
    // In line with a connection, so that a straight wire can go there.
    const [gx, gy] = roundTo(p, STEP);
    const along = (k: 0 | 1, usual: number) =>
      pins
        .filter((q) => Math.abs(q.at[k] - p[k]) < 0.13 && distance(q.at, p) < 3)
        .sort((a, b) => Math.abs(a.at[k] - p[k]) - Math.abs(b.at[k] - p[k]))[0]?.at[k] ?? usual;
    return { at: [along(0, gx), along(1, gy)], pin: null };
  };
  const codeOf = (a: Aim, m: Matrix) => a.pin ?? point(toLocal(m, a.at));

  const itemOf = (i: number) => {
    const item = figure.items[i];
    if (!item?.call || !geometry.items[i]) return null;
    const part = partOf(item.fn);
    return {
      item,
      call: item.call,
      part,
      name: nameOf(item),
      places: placesOf(item),
      at: resolved(x, i),
      m: matrixOf(geometry, i),
    };
  };
  type It = NonNullable<ReturnType<typeof itemOf>>;
  const all = figure.items.flatMap((f) => itemOf(f.i) ?? []);

  const shapeOf = (s: It, p: XY[]): Path[] => {
    if (WIRES.has(s.item.fn))
      return p.length > 1 ? [line(...route(wayOf(s.item) ?? "direct", p))] : [];
    const [a, b] = p;
    return s.part && a ? sketchPart(s.item.fn, a, b) : [];
  };

  /** Lets what is connected to moved places come along, so that nothing comes apart. */
  const follow = (moved: { from: XY; to: XY }[], names: Set<string>, by: XY, but: number[]) => {
    const edits: Edit[] = [];
    const paths: Path[] = [];
    for (const s of all) {
      if (but.includes(s.item.i)) continue;
      const next = s.places.map((p, k): XY | null => {
        const at = s.at[k];
        if (!at) return null;
        const name = /^"([^".]+)/.exec(p.arg.value.code)?.[1];
        if (p.kind === "fixed") return name && names.has(name) ? add(at, by) : null;
        return moved.find((q) => same(q.from, at))?.to ?? null;
      });
      if (!next.some(Boolean)) continue;
      const to = s.at.map((p, k) => next[k] ?? p);
      const wire = s.item.fn === "wire" && wayOf(s.item) === "direct";
      if (wire && s.at.length > 2)
        // Corners next to a moved end give way, so that what was level stays level.
        s.at.forEach((p, k) => {
          for (const n of [k - 1, k + 1]) {
            const q = s.at[n];
            const end = next[n];
            if (next[k] || !q || !end || k === 0 || k === s.at.length - 1) continue;
            if (s.places[k]?.kind !== "abs") continue;
            const at = to[k] ?? p;
            if (level(p, q)) to[k] = [at[0], end[1]];
            else if (upright(p, q)) to[k] = [end[0], at[1]];
          }
        });
      s.places.forEach((p, k) => {
        const [a, b] = [s.at[k], to[k]];
        if (p.kind !== "fixed" && a && b && !same(a, b))
          edits.push(...setPlace(s.places, k, toLocal(s.m, b), toLocal(s.m, a)));
      });
      const [a, b] = s.at;
      const [c, d] = to;
      let way = wayOf(s.item) ?? "direct";
      if (wire && s.at.length === 2 && a && b && c && d && !level(c, d) && !upright(c, d))
        if (level(a, b) || upright(a, b)) {
          // A straight wire gets a corner rather than becoming a slanted one.
          way = level(a, b) ? "x" : "y";
          edits.push(...setWay(text, s.item, way));
        }
      paths.push(...(WIRES.has(s.item.fn) ? [line(...route(way, to))] : shapeOf(s, to)));
    }
    return { edits, paths };
  };

  const shift = (items: number[], by: XY, together: boolean) => {
    const own = all.filter((s) => items.includes(s.item.i));
    const names = new Set(
      own.flatMap((s) => (s.name && s.places.some((p) => p.kind === "abs") ? [s.name] : [])),
    );
    const edits: Edit[] = [];
    const moved: { from: XY; to: XY }[] = [];
    for (const s of own)
      s.places.forEach((p, k) => {
        const at = s.at[k];
        if (!at) return;
        if (p.kind !== "fixed") moved.push({ from: at, to: add(at, by) });
        if (p.kind === "abs" && p.at)
          edits.push({
            from: p.arg.value.from,
            to: p.arg.value.to,
            insert: point(toLocal(s.m, add(at, by))),
          });
      });
    const rest = together ? follow(moved, names, by, items) : { edits: [], paths: [] };
    return { edits: [...edits, ...rest.edits], paths: rest.paths, able: edits.length > 0 };
  };

  const wireCode = (zap: string, a: Aim, b: Aim, m: Matrix) => {
    const straight = level(a.at, b.at) || upright(a.at, b.at);
    return `${zap}${straight ? "wire" : "swire"}(${codeOf(a, m)}, ${codeOf(b, m)})`;
  };
  const wirePath = (a: XY, b: XY) =>
    line(...route(level(a, b) || upright(a, b) ? "direct" : "x", [a, b]));
  const ring = (a: Aim): Path[] => (a.pin ? [circle(a.at, 0.12)] : []);
  const dots = () => pins.map((p) => circle(p.at, 0.05));

  return {
    figure,
    geometry,
    guides: { step: 0.5 },
    selectable: (i) => Boolean(geometry.items[i]?.box),
    snap: (p, free) => aim(p, free).at,
    aids: () => [],
    handles: (i) => {
      const s = itemOf(i);
      if (!s) return [];
      if (s.places.length === 1 || s.item.fn === "node") {
        const own = s.name ? geometry.terminals[s.name] : null;
        return Object.entries(own ?? {}).map(([pin, at]) => ({
          id: `w${pin}`,
          at,
          look: "point",
          label: `Pull a wire from ${pin}`,
        }));
      }
      const out: Handle[] = s.at.map((at, k) => ({
        id: `p${k}`,
        at,
        look: "point",
        label: `End ${k + 1}`,
      }));
      if (s.item.fn === "wire")
        s.at.forEach((p, k) => {
          const q = s.at[k + 1];
          if (q && s.places[k + 1]?.kind !== "rel" && distance(p, q) > 0.6)
            out.push({
              id: `m${k}`,
              at: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2],
              look: "bend",
              label: "New corner",
            });
        });
      return out;
    },
    move: (items, from, to, free) => {
      const by = shiftBy(from, to, free);
      const { edits, paths, able } = shift(items, by, !free);
      if (!able) return NOTHING;
      if (!by[0] && !by[1]) return { change: null, shift: by };
      return { change: { edits, select: items }, shift: by, paths };
    },
    nudge: (items, dx, dy, fine) => {
      const k = fine ? 0.05 : STEP;
      const { edits, able } = shift(items, [dx * k, dy * k], true);
      return able ? { edits, select: items } : null;
    },
    press: () => null,
    drag: (i, handle, to, free): Gesture => {
      const s = itemOf(i);
      if (!s) return NOTHING;
      if (handle[0] === "w") {
        const pin = handle.slice(1);
        const at = s.name && geometry.terminals[s.name]?.[pin];
        if (!at) return NOTHING;
        const a: Aim = { at, pin: quote(`${s.name}.${pin}`) };
        const b = aim(to, free, at);
        if (same(a.at, b.at)) return NOTHING;
        const { zap, before } = prefix(figure);
        return {
          paths: [wirePath(a.at, b.at), ...dots(), ...ring(b)],
          change: appended(figure, [wireCode(zap, a, b, endMatrix(geometry))], before),
        };
      }
      const k = Number(handle.slice(1));
      if (handle[0] === "m") {
        const b = aim(to, free);
        const next = [...s.at.slice(0, k + 1), b.at, ...s.at.slice(k + 1)];
        const edits = insertAfter(s.places, k, toLocal(s.m, b.at));
        return { paths: shapeOf(s, next), change: edits.length ? { edits, select: [i] } : null };
      }
      const old = s.at[k];
      const place = s.places[k];
      if (!old || !place) return NOTHING;
      const b = aim(to, free, old);
      const next = s.at.map((p, n) => (n === k ? b.at : p));
      const other = s.at[k ? k - 1 : 1];
      const paths = [...shapeOf(s, next), ...ring(b)];
      if (same(b.at, old) || (other && same(b.at, other))) return { paths, change: null };
      const [here, there] = [toLocal(s.m, old), toLocal(s.m, b.at)];
      const { value } = place.arg;
      const whole = { from: value.from, to: value.to, insert: codeOf(b, s.m) };
      const edits: Edit[] =
        place.kind === "fixed" || b.pin
          ? [whole, ...setPlace(s.places, k, there, here).slice(1)]
          : setPlace(s.places, k, there, here);
      // The end of a wire is taken off. The end of a component takes its wires along.
      const joined =
        s.part && !free && place.kind !== "fixed"
          ? follow([{ from: old, to: b.at }], new Set(), [0, 0], [i])
          : { edits: [], paths: [] };
      return {
        paths: [...paths, ...joined.paths],
        change: { edits: [...edits, ...joined.edits], select: [i] },
      };
    },
    place: (tool, places, free) => {
      const aims = places
        .map((p) => aim(p, free))
        .filter((a, k, l) => !k || !same(a.at, l[k - 1]?.at ?? a.at));
      const [a, b] = aims;
      if (!a) return NOTHING;
      const { zap, draw, before } = prefix(figure);
      const m = endMatrix(geometry);
      const add = (codes: string[]) => appended(figure, codes, before);
      const last = aims.at(-1) ?? a;
      if (tool === "wire") {
        if (!b) return { change: null, paths: [...dots(), ...ring(a)] };
        return {
          paths: [wirePath(a.at, b.at), ...dots(), ...ring(b)],
          change: add([wireCode(zap, a, b, m)]),
        };
      }
      if (tool === "corners")
        return {
          paths: [...(b ? [line(...aims.map((q) => q.at))] : []), ...dots(), ...ring(last)],
          change: b ? add([`${zap}wire(${aims.map((q) => codeOf(q, m)).join(", ")})`]) : null,
        };
      if (tool === "node" || tool === "open") {
        const name = freeName(figure, "n");
        const code = `${zap}node(${quote(name)}, ${codeOf(a, m)}${tool === "open" ? ", fill: false" : ""})`;
        return { paths: [circle(a.at, 0.06), ...ring(a)], change: add([code]) };
      }
      if (tool === "text")
        return {
          paths: [circle(a.at, 0.1)],
          change: add([`${draw}content(${codeOf(a, m)}, [Text])`]),
        };
      const part = partOf(tool);
      if (!part) return NOTHING;
      const name = freeName(figure, part.stem);
      const code = (places: Aim[]) =>
        `${zap}${tool}(${[quote(name), ...places.map((p) => codeOf(p, m)), ...labelFor(part, name)].join(", ")})`;
      if (!part.two)
        return { paths: [...sketchPart(tool, a.at), ...ring(a)], change: add([code([a])]) };
      if (!b) return { change: null, paths: [...dots(), ...ring(a)] };
      return {
        paths: [...sketchPart(tool, a.at, b.at), ...dots(), ...ring(b)],
        change: distance(a.at, b.at) < 0.4 ? null : add([code([a, b])]),
      };
    },
    remove: (items) => removeItems(x, items, nameOf),
    duplicate: (items) => {
      const by: XY = [1, -1];
      const own = all.filter((s) => items.includes(s.item.i));
      const names = new Map<string, string>();
      for (const s of own)
        if (s.name)
          names.set(
            s.name,
            freeName(figure, s.name.replace(/\d+$/, "") || "x", [...names.values()]),
          );
      const codes = own.map((s) => {
        const edits: Edit[] = s.places.flatMap((p, k): Edit[] => {
          const { from, to, code } = p.arg.value;
          const at = s.at[k];
          const [, name, rest = ""] = /^"([^".]+)(\.[^"]*)?"$/.exec(code) ?? [];
          const copy = name && names.get(name);
          if (copy) return [{ from, to, insert: quote(copy + rest) }];
          return p.kind !== "rel" && at
            ? [{ from, to, insert: point(toLocal(s.m, add(at, by))) }]
            : [];
        });
        const first = positional(s.call)[0]?.value;
        const own = s.item.fn === "node" || s.part ? first : named(s.call, "name");
        const name = s.name && names.get(s.name);
        if (own && name) edits.push({ from: own.from, to: own.to, insert: quote(name) });
        const label = named(s.call, "label");
        const usual = s.part?.symbol && s.name && labelFor(s.part, s.name)[0]?.slice(7);
        if (label && name && s.part && label.code === usual)
          edits.push({
            from: label.from,
            to: label.to,
            insert: labelFor(s.part, name)[0]?.slice(7) ?? "",
          });
        return splice(s.item, edits);
      });
      return codes.length ? appended(figure, codes) : null;
    },
  };
}

// ── The panel ────────────────────────────────────────────────────────────

/** A quarter turn to the left, for components at one place. */
export function rotate(f: Figure, call: Call, by: number): Edit[] {
  const key = early(f) ? "rotate" : "angle";
  const now = named(call, key) ? number(named(call, key), "deg") : 0;
  if (now === null) return [];
  const next = (((now + by) % 360) + 360) % 360;
  return setArg(f.text, call, key, next ? `${next}deg` : null);
}
/** Up to version 0.5, zap had other names for turning components and for its settings. */
const early = (f: Figure) => /^0\.[0-5]\./.test(f.source.version);
export function flip(src: string, call: Call): Edit[] {
  const scale = named(call, "scale");
  if (!scale) return setArgs(src, call, { scale: "(x: 1, y: -1)" });
  return scale.code === "(x: 1, y: -1)" ? setArgs(src, call, { scale: null }) : [];
}
/** The two ends change places. */
export function reverse(item: Item): Edit[] {
  const [a, b] = placesOf(item).map((p) => p.arg.value);
  return a && b
    ? [
        { from: a.from, to: a.to, insert: b.code },
        { from: b.from, to: b.to, insert: a.code },
      ]
    : [];
}
/** Where the figure chooses between the two families of symbols. */
export function variantOf(f: Figure) {
  for (const item of f.items) {
    if (item.fn !== "set-style") continue;
    const m = /\bvariant:\s*"(iec|ieee|alt)"/.exec(item.code);
    if (m?.[1]) {
      const at = item.from + m.index + m[0].length - 1;
      return { value: m[1], at: { from: at - m[1].length, to: at } };
    }
  }
  return null;
}
export function setVariant(f: Figure, value: string): Edit[] {
  const now = variantOf(f);
  if (now) return [{ ...now.at, insert: value }];
  const { zap, draw } = prefix(f);
  const setting = `variant: "${value}"`;
  return prepend(
    f,
    early(f) ? `${zap}set-style(${setting})` : `${draw}set-style(zap: (${setting}))`,
  );
}
