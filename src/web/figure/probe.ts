import { children, digits, named, parse, type Span } from "./code";
import type { Figure } from "./figure";

/**
 * The figure is drawn by Typst itself, so the canvas shows exactly what will
 * be printed. Around every item goes a wrapper that notes where it ended up.
 * The notes travel in the picture, as the address of a link nobody can see.
 */
const PROBE = `#let _galley-round(p) = (calc.round(float(p.at(0)), digits: 3), calc.round(float(p.at(1)), digits: 3))
#let _galley-matrix(m) = (m.at(0).at(0), m.at(1).at(0), m.at(0).at(1), m.at(1).at(1), m.at(0).at(3), m.at(1).at(3)).map(v => calc.round(float(v), digits: 5))
#let _galley-state(ctx, key) = ctx.at("shared-state", default: (:)).at("fletcher", default: (:)).at(key, default: none)
#let _galley-item(cetz, i, coords, body) = {
  if type(body) != array { return body }
  (ctx => {
    if _galley-state(ctx, "pass") not in (none, "final") { return (ctx: cetz.process.many(ctx, body).ctx) }
    let matrix = ctx.transform
    let points = if coords.len() > 0 {
      cetz.coordinate.resolve(ctx, ..coords).slice(1).map(p => _galley-round(cetz.util.apply-transform(matrix, p)))
    } else { () }
    let r = cetz.process.many(ctx, body)
    let paths = ()
    for d in r.drawables {
      if "hidden" in d.at("tags", default: ()) or d.at("hidden", default: false) { continue }
      if d.type == "content" {
        let ((x, y, ..), w, h) = (d.pos, d.width / 2, d.height / 2)
        paths.push((_galley-round((x - w, y - h)), true, (("l", _galley-round((x + w, y - h))), ("l", _galley-round((x + w, y + h))), ("l", _galley-round((x - w, y + h))))))
      } else if d.type == "path" {
        for (origin, closed, segments) in d.segments {
          paths.push((_galley-round(origin), closed, segments.map(((k, ..p)) => (k, ..p.map(_galley-round)))))
        }
      }
    }
    let seen = r.ctx.at("galley", default: (:))
    seen.insert(str(i), (
      points: points,
      matrix: _galley-matrix(matrix),
      paths: paths.slice(0, calc.min(paths.len(), 60)),
      box: if r.bounds != none { (_galley-round(r.bounds.low), _galley-round(r.bounds.high)) },
      nodes: (_galley-state(ctx, "current-node"), _galley-state(r.ctx, "current-node")),
    ))
    r.ctx.insert("galley", seen)
    r
  },)
}
#let _galley-end(cetz, terminals) = (ctx => {
  let pass = _galley-state(ctx, "pass")
  if pass not in (none, "final") { return (ctx: ctx) }
  let at(c) = _galley-round(cetz.util.apply-transform(ctx.transform, cetz.coordinate.resolve(ctx, c).at(1)))
  let data = (unit: ctx.length / 1pt, items: ctx.at("galley", default: (:)), terminals: (:), matrix: _galley-matrix(ctx.transform), down: cetz.version < version(0, 5, 0))
  for (name, anchors) in terminals {
    let known = if name in ctx.nodes { (ctx.nodes.at(name).anchors)(()) } else { () }
    data.terminals.insert(name, (:))
    for a in anchors { if a in known { data.terminals.at(name).insert(a, at(name + "." + a)) } }
  }
  if pass != none {
    let nodes = _galley-state(ctx, "nodes")
    data.nodes = nodes.map(n => (uv: n.uv-pos, pos: _galley-round(n.pos), low: _galley-round(n.bounds.low), high: _galley-round(n.bounds.high)))
    let uv = nodes.filter(n => n.uv-pos != none).map(n => n.uv-pos)
    let span(k) = if uv.len() == 0 { (-6, 7) } else {
      (calc.floor(calc.min(..uv.map(p => p.at(k)))) - 6, calc.ceil(calc.max(..uv.map(p => p.at(k)))) + 7)
    }
    let (u, v) = (span(0), span(1))
    data.grid = (
      u: u.at(0),
      v: v.at(0),
      x: range(..u).map(i => at((uv: (i, 0))).at(0)),
      y: range(..v).map(i => at((uv: (0, i))).at(1)),
    )
  }
  let all = json.encode(data, pretty: false)
  let part = 6000
  let body = box(width: 1pt, height: 1pt, for k in range(calc.ceil(all.len() / part)) {
    place(link("galley:" + all.slice(k * part, calc.min(all.len(), (k + 1) * part)), box(width: 1pt, height: 1pt)))
  })
  ctx.transform = cetz.matrix.ident(4)
  let origin = if pass != none { (xy: (0, 0)) } else { (0, 0) }
  let note = cetz.draw.content(origin, body)
  // An empty figure is not drawn at all, so there the note has to count as a part of it.
  let empty = data.items.values().all(i => i.box == none)
  cetz.process.many(ctx, if empty { note } else { cetz.draw.floating(note) })
},)
`;

export type XY = [number, number];
/** A start, whether it closes, and lines ("l") or cubic curves ("c"). */
export type Path = [XY, boolean, ["l" | "c", ...XY[]][]];
/** From an item's own coordinates to those of the figure: two columns, then the shift. */
export type Matrix = [number, number, number, number, number, number];
export interface Placed {
  points: XY[];
  matrix: Matrix;
  paths: Path[];
  box: [XY, XY] | null;
  /** From which to which node, counted over the whole figure, this item draws. */
  nodes: [number | null, number | null];
}
export interface Geometry {
  /** Points per unit. */
  unit: number;
  items: Record<string, Placed>;
  /** Where the connections of named components are. */
  terminals: Record<string, Record<string, XY>>;
  /** What applies to something added at the end. */
  matrix: Matrix;
  nodes?: { uv: XY | null; pos: XY; low: XY; high: XY }[];
  /** Where the rows and columns of a diagram are, starting with number `u` and `v`. */
  grid?: { u: number; v: number; x: number[]; y: number[] };
}
/** What Typst made of a figure. All lengths of the picture are in points. */
export interface Drawing {
  url: string;
  width: number;
  height: number;
  /** Where the figure's origin is in the picture. */
  origin: XY;
  /** Null for figures that have no canvas. */
  geometry: Geometry | null;
}

export const MARGIN = 20;

/** What stands in front of a figure in its file and may matter for it. */
export function preamble(before: string) {
  const top = parse(before).topNode;
  const kept: string[] = [];
  const text = (n: Span) => before.slice(n.from, n.to);
  for (const n of children(top)) {
    if (n.name === "ModuleImport" || n.name === "LetBinding") kept.push(`#${text(n)}`);
    // Page and document settings do not belong to a figure.
    if (n.name === "SetRule" && /^set (?:text|math|par|std\.text)\b/.test(text(n)))
      kept.push(`#${text(n)}`);
  }
  return kept.join("\n");
}

export interface Request {
  figure: Figure;
  /** Everything in the file before the figure. */
  before: string;
  /** The coordinates of an item, as code. */
  coords: (i: number) => string[];
  /** Connection points to locate: names of items and their anchors. */
  terminals: Record<string, string[]>;
  probe: boolean;
}

export function drawingSource({ figure, before, coords, terminals, probe }: Request) {
  const head = `${preamble(before)}
#set page(width: auto, height: auto, margin: ${MARGIN}pt, fill: none)
`;
  const { text, items, source, body, form } = figure;
  if (!probe) {
    // A width in percent needs a page to be measured against.
    const wide = named(figure.call, "width")?.code.includes("%");
    return head + (wide ? `#block(width: 16cm)[${text}]` : text);
  }
  const cetz = source.pkg === "cetz" ? "_galley-package" : "_galley-package.cetz";
  const list = (codes: string[]) => `(${codes.map((c) => `${c}, `).join("")})`;
  let out = "";
  let at = 0;
  for (const item of items) {
    out += text.slice(at, item.from);
    out += `_galley-item(${cetz}, ${item.i}, ${list(coords(item.i))}, ${item.code})`;
    at = item.to;
  }
  const names = Object.entries(terminals).map(
    ([n, anchors]) => `"${n}": ${list(anchors.map((a) => `"${a}"`))}`,
  );
  const end = `_galley-end(${cetz}, (${names.join(", ") || ":"}))`;
  const rest = text.slice(at, body.to);
  const comma =
    form === "args" && figure.call.args.length > 0 && !/,\s*(?:\/\/[^\n]*\s*)?$/.test(rest);
  out += `${rest}${comma ? "," : ""}\n${end}\n${text.slice(body.to)}`;
  return `${PROBE}#import "@preview/${source.pkg}:${source.version}" as _galley-package
${head}${out}`;
}

/** Takes the notes out of the picture. */
export function readDrawing(svg: string): Omit<Drawing, "url"> & { svg: string } {
  const root = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
  const size = (name: string) => Number.parseFloat(root.getAttribute(name) ?? "") || 0;
  let json = "";
  let origin: XY = [MARGIN, MARGIN];
  let first = true;
  for (const a of root.querySelectorAll("a")) {
    const href = a.getAttribute("href") ?? "";
    if (!href.startsWith("galley:")) continue;
    json += href.slice(7);
    if (first) {
      first = false;
      const m = new DOMMatrix();
      const chain: Element[] = [];
      for (let e: Element | null = a; e && e !== root; e = e.parentElement) chain.unshift(e);
      for (const e of chain) {
        const t = e.getAttribute("transform");
        // Typst writes numbers without units, which CSS does not accept.
        if (t) m.multiplySelf(transform(t));
      }
      const p = m.transformPoint({ x: 0.5, y: 0.5 });
      origin = [p.x, p.y];
    }
    a.remove();
  }
  return {
    width: size("width"),
    height: size("height"),
    origin,
    geometry: json ? upward(JSON.parse(json)) : null,
    svg: new XMLSerializer().serializeToString(root),
  };
}
/** Before version 0.5, CeTZ counted downward inside. */
export function upward({ down, ...g }: Geometry & { down?: boolean }): Geometry {
  if (!down) return g;
  const flip = ([x, y]: XY): XY => [x, -y];
  const turn = ([a, b, c, d, x, y]: Matrix): Matrix => [a, -b, c, -d, x, -y];
  const each = <T, U>(of: Record<string, T>, f: (v: T) => U) =>
    Object.fromEntries(Object.entries(of).map(([k, v]) => [k, f(v)]));
  return {
    ...g,
    matrix: turn(g.matrix),
    terminals: each(g.terminals, (t) => each(t, flip)),
    items: each(g.items, (p) => ({
      ...p,
      points: p.points.map(flip),
      matrix: turn(p.matrix),
      paths: p.paths.map(
        ([start, closed, segments]): Path => [
          flip(start),
          closed,
          segments.map(([k, ...q]) => [k, ...q.map(flip)]),
        ],
      ),
      box: p.box && [
        [p.box[0][0], -p.box[1][1]],
        [p.box[1][0], -p.box[0][1]],
      ],
    })),
  };
}
function transform(text: string) {
  const m = new DOMMatrix();
  for (const [, name, inside = ""] of text.matchAll(/(\w+)\(([^)]*)\)/g)) {
    const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = inside.split(/[\s,]+/).map(Number);
    if (name === "translate") m.translateSelf(a, b);
    else if (name === "scale") m.scaleSelf(a, b || a);
    else if (name === "rotate") m.rotateSelf(a);
    else if (name === "matrix") m.multiplySelf(new DOMMatrix([a, b, c, d, e, f]));
  }
  return m;
}

/** An outline for the screen. */
export function pathData(paths: Path[], at: (p: XY) => XY) {
  const xy = (p: XY) => at(p).map(digits).join(" ");
  return paths
    .map(
      ([start, closed, segments]) =>
        `M${xy(start)}${segments.map(([k, ...p]) => `${k === "l" ? "L" : "C"}${p.map(xy).join(" ")}`).join("")}${closed ? "Z" : ""}`,
    )
    .join("");
}
/** The same outline as short straight lines, for measuring distances. */
export function flatten([start, closed, segments]: Path): XY[] {
  const out: XY[] = [start];
  let last = start;
  for (const [k, ...p] of segments) {
    const [a, b, c] = p;
    if (k === "c" && a && b && c) {
      for (let n = 1; n <= 10; n++) {
        const t = n / 10;
        const s = 1 - t;
        const at = (i: 0 | 1) =>
          s ** 3 * last[i] + 3 * s * s * t * a[i] + 3 * s * t * t * b[i] + t ** 3 * c[i];
        out.push([at(0), at(1)]);
      }
      last = c;
    } else if (a) {
      out.push(a);
      last = a;
    }
  }
  if (closed) out.push(start);
  return out;
}
