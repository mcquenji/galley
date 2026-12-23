import {
  type Arg,
  type Call,
  children,
  contentOf,
  dropArgs,
  type Edit,
  markupOf,
  named,
  number,
  parse,
  plain,
  point,
  positional,
  readCall,
  setArg,
  setArgs,
  unplain,
  type Value,
} from "./code";
import { append, type Figure, type Item, remove } from "./figure";
import {
  box,
  type Canvas,
  type Change,
  distance,
  type Gesture,
  line,
  NOTHING,
  same,
  sub,
} from "./kind";
import { flatten, type Geometry, type Path, type XY } from "./probe";

// ── Reading ──────────────────────────────────────────────────────────────

export interface ClassBox {
  stereotype: string;
  name: string;
  /** Attributes, then methods: one text per compartment, one line per member. */
  members: string[];
}
export interface FlowNode {
  item: Item;
  call: Call;
  position: Arg | null;
  name: string | null;
  body: Arg | null;
  shape: string;
  /** Row and column. Null if only Typst knows. */
  uv: XY | null;
}

const isPosition = (v: Value) => !["label", "content", "math"].includes(v.type);

export function readNode(item: Item): FlowNode | null {
  const { call } = item;
  if (item.fn !== "node" || !call) return null;
  const free = positional(call);
  const encloses = named(call, "enclose");
  const position = !encloses && free[0] && isPosition(free[0].value) ? free[0] : null;
  const rest = position ? free.slice(1) : free;
  const label = rest.find((a) => a.value.type === "label");
  const nameArg = named(call, "name") ?? label?.value;
  const shape = named(call, "shape");
  return {
    item,
    call,
    position,
    name: nameArg?.type === "label" || nameArg?.type === "string" ? nameArg.value : null,
    body: rest.find((a) => a !== label) ?? call.args.find((a) => a.name === "body") ?? null,
    shape: shape?.type === "string" ? shape.value : shape ? "own" : "rect",
    uv: position ? pair(position.value) : null,
  };
}
export function pair(v: Value): XY | null {
  if (v.type !== "array" || v.items.length !== 2) return null;
  const [x, y] = v.items.map((n) => number(n));
  return x === null || y === null || x === undefined || y === undefined ? null : [x, y];
}

type End =
  /** The name of a node. */
  | { type: "name"; name: string }
  | { type: "uv"; uv: XY }
  /** The node before, or the one after. */
  | { type: "auto" }
  /** Steps from the place before. */
  | { type: "steps"; by: XY }
  | { type: "other" };
export interface FlowEdge {
  item: Item;
  call: Call;
  /** The arguments that say where it goes. */
  places: Arg[];
  ends: End[];
  marks: Arg | null;
  label: Arg | null;
  side: Arg | null;
  flags: Arg[];
}

const FLAGS = new Set(["dashed", "dotted", "double", "triple", "crossing"]);
const STEPS = /^[utdblrnsew,]+$/;
const DIRECTIONS: Record<string, XY> = {
  t: [0, -1],
  n: [0, -1],
  u: [0, -1],
  b: [0, 1],
  s: [0, 1],
  d: [0, 1],
  l: [-1, 0],
  w: [-1, 0],
  r: [1, 0],
  e: [1, 0],
};
const SIDES = new Set(["left", "right", "center", "top", "bottom"]);

/** Follows the way fletcher tells its arguments apart. */
export function readEdge(item: Item): FlowEdge | null {
  const { call } = item;
  if (item.fn !== "edge" || !call) return null;
  let args = positional(call);
  const isPlace = ({ value: v }: Arg) =>
    v.type === "array" ||
    v.type === "dict" ||
    v.type === "label" ||
    (v.type === "word" && v.value === "auto");
  const isSteps = ({ value: v }: Arg) => v.type === "string" && STEPS.test(v.value);
  const isMarks = ({ value: v }: Arg) => v.type === "string" && !FLAGS.has(v.value);
  const isSide = ({ value: v }: Arg) => v.type === "word" && SIDES.has(v.value);
  const places: Arg[] = [];
  const ends: End[] = [];
  const take = (a: Arg) => {
    places.push(a);
    const v = a.value;
    if (v.type === "string")
      for (const steps of v.value.split(",").filter(Boolean))
        ends.push({
          type: "steps",
          by: [...steps].reduce<XY>(
            (p, c) => [p[0] + (DIRECTIONS[c]?.[0] ?? 0), p[1] + (DIRECTIONS[c]?.[1] ?? 0)],
            [0, 0],
          ),
        });
    else {
      const uv = pair(v);
      ends.push(
        v.type === "label"
          ? { type: "name", name: v.value }
          : uv
            ? { type: "uv", uv }
            : v.type === "word"
              ? { type: "auto" }
              : { type: "other" },
      );
    }
    args = args.filter((x) => x !== a);
  };
  let first = false;
  let tail = false;
  if (args[0] && isPlace(args[0])) {
    take(args[0]);
    first = true;
  }
  while (args[0] && (isPlace(args[0]) || isSteps(args[0]))) {
    take(args[0]);
    tail = true;
  }
  let marks: Arg | null = null;
  if (!tail && args[0] && args[1] && isMarks(args[0]) && (isPlace(args[1]) || isSteps(args[1]))) {
    marks = args[0];
    take(args[1]);
    tail = true;
    args = args.filter((a) => a !== marks);
  }
  const loop = call.args.some((a) => a.name === "loop" || a.name === "bow");
  if (!first) ends.unshift({ type: "auto" });
  if (!tail && !loop) ends.push({ type: "auto" });
  const side = args.find(isSide) ?? null;
  args = args.filter((a) => a !== side);
  let label: Arg | null = null;
  for (const a of args.slice(0, 2))
    if (isMarks(a)) marks ??= a;
    else if (a.value.type !== "string") label ??= a;
  return {
    item,
    call,
    places,
    ends,
    marks: marks ?? call.args.find((a) => a.name === "marks") ?? null,
    label: label ?? call.args.find((a) => a.name === "label") ?? null,
    side: side ?? call.args.find((a) => a.name === "label-side") ?? null,
    flags: args.filter((a) => a.value.type === "string" && FLAGS.has(a.value.value)),
  };
}

export interface Flow {
  figure: Figure;
  nodes: FlowNode[];
  edges: FlowEdge[];
}
export const readFlow = (figure: Figure): Flow => ({
  figure,
  nodes: figure.items.flatMap((i) => readNode(i) ?? []),
  edges: figure.items.flatMap((i) => readEdge(i) ?? []),
});

/** Where an edge's place is: a node if there is one, and the row and column. */
export interface Spot {
  node: FlowNode | null;
  uv: XY | null;
}
export function spots(flow: Flow, edge: FlowEdge, uvOf: (n: FlowNode) => XY | null): Spot[] {
  const out: Spot[] = [];
  const at = (n: FlowNode | undefined): Spot => ({ node: n ?? null, uv: n ? uvOf(n) : null });
  for (const [k, end] of edge.ends.entries()) {
    if (end.type === "name") out.push(at(flow.nodes.find((n) => n.name === end.name)));
    else if (end.type === "auto")
      out.push(
        at(
          k === 0
            ? flow.nodes.findLast((n) => n.item.i < edge.item.i)
            : flow.nodes.find((n) => n.item.i > edge.item.i),
        ),
      );
    else {
      const before = out.at(-1)?.uv;
      const uv: XY | null =
        end.type === "uv"
          ? end.uv
          : end.type === "steps" && before
            ? [before[0] + end.by[0], before[1] + end.by[1]]
            : null;
      const node =
        uv &&
        flow.nodes.find((n) => {
          const p = uvOf(n);
          return p && same(p, uv);
        });
      out.push({ node: node ?? null, uv });
    }
  }
  return out;
}

// ── Class boxes ──────────────────────────────────────────────────────────

export function readClass(body: Arg | null): ClassBox | null {
  if (!body?.value.code.startsWith("table(")) return null;
  const src = `#${body.value.code}`;
  const node = children(parse(src).topNode)[1];
  const table = node && readCall(src, node);
  if (!table) return null;
  const [head, ...cells] = positional(table).map((a) => a.value);
  const title = /^align\(center\)\[([\s\S]*)\]$/.exec(head?.code ?? "")?.[1];
  const m = /^(?:«([^»]*)» \\ )?[*_]{1,2}([\s\S]*?)[*_]{1,2}$/.exec(title ?? "");
  if (!m || cells.some((c) => c.type !== "content")) return null;
  return {
    stereotype: unplain(m[1] ?? ""),
    name: unplain(m[2] ?? ""),
    members: cells.map((c) =>
      c.type === "content"
        ? c.text
            .trim()
            .split(/\s*(?<!\\)\\\s+/)
            .map(unplain)
            .join("\n")
        : "",
    ),
  };
}
export function classCode({ stereotype, name, members }: ClassBox) {
  const kind = stereotype.trim() ? `«${plain(stereotype.trim())}» \\ ` : "";
  const cells = members.map(
    (m) =>
      `[${m
        .split("\n")
        .map((l) => plain(l.trim()))
        .join(" \\ ")
        .replace(/(?: \\ )+$/, "")}]`,
  );
  // An empty name would leave two stars, which mean something else.
  const title = `[${kind}*${plain(name.trim()) || "~"}*]`;
  return `table(columns: 1, align: left, stroke: 0.6pt, align(center)${title}, ${cells.join(", ")})`;
}

// ── Arrows ───────────────────────────────────────────────────────────────

export interface Marks {
  start: string;
  line: string;
  end: string;
}
export const LINES: Record<string, string> = {
  "-": "Solid",
  "--": "Dashed",
  "..": "Dotted",
  "=": "Double",
  "~": "Wavy",
};
/** Arrowheads by the name used at the end of a line. */
export const HEADS: Record<string, string> = {
  "": "None",
  "|>": "Filled",
  ">": "Open",
  ">>": "Double",
  "}>": "Swept",
  hollow: "Triangle",
  diamond: "Diamond",
  "diamond*": "Filled diamond",
  o: "Circle",
  "*": "Dot",
  "|": "Bar",
  x: "Cross",
  hook: "Hook",
  "hook'": "Hook, other way",
  "1!": "Exactly one",
  "1?": "Zero or one",
  "n!": "One or many",
  "n?": "Any number",
};
/** Heads of class diagrams are drawn larger than arrows. */
const LARGE = new Set(["hollow", "diamond", "diamond*"]);
const AT_START: Record<string, string> = { "|>": "<|", ">": "<", ">>": "<<", "}>": "<{" };
const FROM_START = Object.fromEntries(Object.entries(AT_START).map(([a, b]) => [b, a]));
const FILLED = '(inherit: "diamond", fill: black)';

const MARKS = /^([^-=. ~]*)(- -|---|--|-|==|=|\. \.|\.\.\.|\.\.|~| )([^-=. ~]*)$/;

/** Null if the arrow is something this editor has no name for. */
export function readMarks(edge: FlowEdge): Marks | null {
  const v = edge.marks?.value;
  const dash = named(edge.call, "dash");
  let marks: Marks = { start: "", line: "-", end: "" };
  if (v?.type === "string") {
    const m = MARKS.exec(v.value === "" ? "-" : v.value);
    if (!m) return null;
    marks = { start: FROM_START[m[1] ?? ""] ?? m[1] ?? "", line: m[2] ?? "-", end: m[3] ?? "" };
  } else if (v?.type === "array" && v.items.length === 2) {
    const [start, end] = v.items.map((x) =>
      x.type === "string"
        ? x.value
        : x.type === "word" && x.value === "none"
          ? ""
          : x.type === "dict" && x.entries.inherit?.code === '"diamond"' && x.entries.fill
            ? "diamond*"
            : null,
    );
    if (start == null || end == null) return null;
    marks = { start: FROM_START[start] ?? start, line: "-", end };
  } else if (v) return null;
  const flag = edge.flags[0]?.value;
  const extra = dash?.type === "string" ? dash.value : flag?.type === "string" ? flag.value : "";
  if (extra) {
    const line = { dashed: "--", dotted: "..", double: "=" }[extra];
    if (!line) return null;
    marks.line = line;
  }
  return HEADS[marks.start] && HEADS[marks.end] && LINES[marks.line] ? marks : null;
}

/** The arguments that make an arrow look like this. */
function marksCode({ start, line: l, end }: Marks) {
  const large = LARGE.has(start) || LARGE.has(end);
  const scale = large ? "180%" : null;
  if (start !== "diamond*" && end !== "diamond*")
    return {
      free: `"${AT_START[start] ?? start}${l}${end}"`,
      args: { marks: null, dash: null, extrude: null, "mark-scale": scale },
    };
  const code = (s: string) => (s === "diamond*" ? FILLED : s ? `"${s}"` : "none");
  const dash = { "--": '"dashed"', "..": '"dotted"' }[l] ?? null;
  return {
    free: null,
    args: {
      marks: `(${code(AT_START[start] ?? start)}, ${code(end)})`,
      dash,
      extrude: l === "=" ? "(-2, 2)" : null,
      "mark-scale": scale,
    },
  };
}
export function setMarks(src: string, edge: FlowEdge, next: Marks): Edit[] {
  const { free, args } = marksCode(next);
  const { call, marks, flags } = edge;
  const scale = named(call, "mark-scale");
  const rest: Record<string, string | null> = { ...args };
  // A size somebody chose stays.
  if (scale && scale.code !== "180%") delete rest["mark-scale"];
  const drop = new Set<Arg>(flags);
  const edits: Edit[] = [];
  if (marks && marks.name === null) {
    if (free) edits.push({ from: marks.from, to: marks.to, insert: free });
    else drop.add(marks);
  } else if (free) {
    const last = edge.places.reduce((a, p) => Math.max(a, p.to), 0);
    edits.push(
      last
        ? { from: last, to: last, insert: `, ${free}` }
        : {
            from: call.inside?.from ?? call.to,
            to: call.inside?.from ?? call.to,
            insert: call.args.length ? `${free}, ` : free,
          },
    );
  }
  return [...edits, ...setArgs(src, call, rest, [...drop])];
}
// ── Changing ─────────────────────────────────────────────────────────────

/** Names that no node has yet. */
export function freeNames(flow: Flow, count: number, stem = "n") {
  const taken = new Set(flow.nodes.map((n) => n.name));
  for (const m of flow.figure.text.matchAll(/<([\w-]+)>/g)) taken.add(m[1] ?? "");
  const out: string[] = [];
  // States are counted from zero.
  for (let n = stem === "q" ? 0 : 1; out.length < count; n++)
    if (!taken.has(`${stem}${n}`)) out.push(`${stem}${n}`);
  return out;
}

/** Replaces all places of an edge by new ones. */
function setPlaces(src: string, edge: FlowEdge, codes: string[]): Edit[] {
  const [first, ...rest] = edge.places;
  if (first)
    return [
      { from: first.from, to: first.to, insert: codes.join(", ") },
      ...dropArgs(src, edge.call, rest),
    ];
  const at = edge.call.inside?.from ?? edge.call.to;
  return [{ from: at, to: at, insert: codes.join(", ") + (edge.call.args.length ? ", " : "") }];
}

export interface EdgeLook {
  marks: Marks;
  /** Further arguments. */
  extra?: string;
}
export const ARROW: EdgeLook = { marks: { start: "", line: "-", end: "|>" } };
export const ARROWS: Record<string, EdgeLook> = {
  arrow: ARROW,
  line: { marks: { start: "", line: "-", end: "" } },
  inherits: { marks: { start: "", line: "-", end: "hollow" } },
  implements: { marks: { start: "", line: "--", end: "hollow" } },
  uses: { marks: { start: "", line: "--", end: ">" } },
  aggregates: { marks: { start: "diamond", line: "-", end: "" } },
  composes: { marks: { start: "diamond*", line: "-", end: "" } },
  maps: { marks: { start: "", line: "-", end: ">" } },
  injects: { marks: { start: "hook", line: "-", end: ">" } },
  surjects: { marks: { start: "", line: "-", end: ">>" } },
  equals: { marks: { start: "", line: "=", end: "" } },
};
/** Arrows between boxes of a kind, when a new box is added with its + button. */
const NEXT_ARROW: Record<string, string> = { class: "inherits", interface: "implements" };

const STEP = () => ({ body: "[Step]", args: ["corner-radius: 2pt"] });
export const NODES: Record<string, (name: string) => { body: string; args: string[] }> = {
  step: STEP,
  terminal: () => ({ body: "[Start]", args: ['shape: "pill"'] }),
  decision: () => ({ body: "[Yes or no?]", args: ['shape: "diamond"'] }),
  io: () => ({ body: "[Input]", args: ['shape: "parallelogram"'] }),
  data: () => ({ body: "[Data]", args: ['shape: "cylinder"'] }),
  state: (n) => ({ body: `$q_${n.replace(/\D/g, "") || 0}$`, args: ['shape: "circle"'] }),
  accepting: (n) => ({
    body: `$q_${n.replace(/\D/g, "") || 0}$`,
    args: ['shape: "circle"', "extrude: (0, 3)"],
  }),
  class: () => ({
    body: classCode({
      stereotype: "",
      name: "Name",
      members: ["- attribute: String", "+ method()"],
    }),
    args: ["inset: 0pt", "stroke: none"],
  }),
  interface: () => ({
    body: classCode({ stereotype: "interface", name: "Name", members: ["+ method()"] }),
    args: ["inset: 0pt", "stroke: none"],
  }),
  formula: () => ({ body: "$A$", args: ["stroke: none"] }),
  text: () => ({ body: "[Text]", args: ["stroke: none"] }),
};
const nodeCode = (kind: string, uv: XY, name: string) => {
  const { body, args } = (NODES[kind] ?? STEP)(name);
  return `node(${[point(uv), body, ...args, `name: <${name}>`].join(", ")})`;
};
const edgeCode = (from: string, to: string | null, look: EdgeLook, more: string[] = []) => {
  const { free, args } = marksCode(look.marks);
  const rest = Object.entries(args).flatMap(([k, v]) => (v ? [`${k}: ${v}`] : []));
  return `edge(${[from, to, free, ...rest, ...more].filter(Boolean).join(", ")})`;
};

/** How the calls are written in this file: `node`, or `fletcher.node`. */
function speller(f: Figure) {
  const { names, module } = f.source;
  const local = (fn: string) => {
    if (names === "*") return fn;
    const own = Object.entries(names).find(([, original]) => original === fn)?.[0];
    if (own) return own;
    const used = f.items.find((i) => i.fn === fn && i.call)?.call?.callee;
    return used ?? (module ? `${module}.${fn}` : fn);
  };
  return (code: string) => code.replace(/^(node|edge)(?=\()/, (fn) => local(fn));
}

const interpolate = (list: number[], first: number, u: number) => {
  const i = Math.max(0, Math.min(list.length - 2, Math.floor(u - first)));
  const a = list[i] ?? 0;
  return a + ((list[i + 1] ?? a) - a) * (u - first - i);
};
const invert = (list: number[], first: number, x: number) => {
  const up = (list.at(-1) ?? 0) >= (list[0] ?? 0);
  let i = list.findIndex((v) => (up ? v > x : v < x)) - 1;
  if (i === -2) i = list.length - 2;
  i = Math.max(0, i);
  const a = list[i] ?? 0;
  const b = list[i + 1] ?? a + 1;
  return first + i + (b === a ? 0 : (x - a) / (b - a));
};

export function flowCanvas(figure: Figure, geometry: Geometry): Canvas & { flow: Flow } {
  const flow = readFlow(figure);
  const spell = speller(figure);
  const { text } = figure;
  const grid = geometry.grid ?? { u: 0, v: 0, x: [0, 1], y: [1, 0] };
  const world = ([u, v]: XY): XY => [
    interpolate(grid.x, grid.u, u),
    interpolate(grid.y, grid.v, v),
  ];
  const cell = ([x, y]: XY): XY => [invert(grid.x, grid.u, x), invert(grid.y, grid.v, y)];
  const round = (uv: XY, free: boolean): XY => {
    const k = free ? 20 : 2;
    return [Math.round(uv[0] * k) / k, Math.round(uv[1] * k) / k];
  };
  const placed = (n: FlowNode) => {
    const nodes = geometry.items[n.item.i]?.nodes;
    return nodes?.[0] == null ? null : (geometry.nodes?.[nodes[0]] ?? null);
  };
  const uvOf = (n: FlowNode): XY | null => n.uv ?? placed(n)?.uv ?? null;
  const centerOf = (n: FlowNode): XY => placed(n)?.pos ?? world(uvOf(n) ?? [0, 0]);
  const nodeAt = (i: number | null) => flow.nodes.find((n) => n.item.i === i) ?? null;
  const edgeAt = (i: number | null) => flow.edges.find((e) => e.item.i === i) ?? null;
  const taken = (uv: XY) =>
    flow.nodes.some((n) => {
      const p = uvOf(n);
      return p && Math.abs(p[0] - uv[0]) < 0.5 && Math.abs(p[1] - uv[1]) < 0.5;
    });

  /** The code for a node's name, giving it one if it has none. */
  const namer = (reserved: string[] = []) => {
    const given = new Map<number, string>();
    const edits: Edit[] = [];
    let free = freeNames(flow, flow.nodes.length + 1).filter((n) => !reserved.includes(n));
    return {
      edits,
      of: (n: FlowNode) => {
        const name = n.name ?? given.get(n.item.i);
        if (name) return `<${name}>`;
        const [next = "n", ...rest] = free;
        free = rest;
        given.set(n.item.i, next);
        edits.push(...setArg(text, n.call, "name", `<${next}>`));
        return `<${next}>`;
      },
    };
  };

  /** A node as an edge can refer to it: a name is not known before the node is. */
  const refer = (names: ReturnType<typeof namer>, e: FlowEdge, n: FlowNode, uv = uvOf(n)) =>
    n.item.i > e.item.i && uv ? point(uv) : names.of(n);

  /** Between two nodes that are already connected, a straight line would hide the other one. */
  const connect = (
    from: FlowNode,
    /** Or the name of a new one. */
    to: FlowNode | string,
    look: EdgeLook,
    back = false,
  ): { code: string; edits: Edit[] } => {
    const names = namer(typeof to === "string" ? [to] : []);
    const a = names.of(from);
    if (typeof to !== "string" && to.item.i === from.item.i)
      return { code: edgeCode(a, null, look, ["loop: top"]), edits: names.edits };
    const busy =
      typeof to !== "string" &&
      flow.edges.some((e) => {
        const [p, ...rest] = spots(flow, e, uvOf);
        const pairOf = [p?.node?.item.i, rest.at(-1)?.node?.item.i];
        return pairOf.includes(from.item.i) && pairOf.includes(to.item.i) && !named(e.call, "bend");
      });
    const b = typeof to === "string" ? `<${to}>` : names.of(to);
    return {
      code: edgeCode(back ? b : a, back ? a : b, look, busy ? ["bend: 30deg"] : []),
      edits: names.edits,
    };
  };
  const finish = (edits: Edit[], codes: string[], select = [figure.items.length]): Change => ({
    edits: [...edits, ...append(figure, codes.map(spell))],
    select,
  });

  /** Another node like this one, connected to it. */
  const grow = (from: FlowNode, uv: XY): Change => {
    const kind = kindOf(from);
    const [name = "n"] = freeNames(flow, 1, kind === "state" || kind === "accepting" ? "q" : "n");
    const next =
      { terminal: "step", decision: "step", accepting: "state", interface: "class" }[kind] ?? kind;
    const arrow = NEXT_ARROW[kind];
    // The general class stands above the special one, which points at it.
    const back = arrow !== undefined && uv[1] > (uvOf(from)?.[1] ?? 0);
    const { code, edits } = connect(from, name, ARROWS[arrow ?? "arrow"] ?? ARROW, back);
    return finish(edits, [nodeCode(next, uv, name), code]);
  };
  const beside = (from: FlowNode, [du, dv]: XY): XY => {
    const [u, v] = uvOf(from) ?? [0, 0];
    let uv: XY = [u + du, v + dv];
    while (taken(uv)) uv = [uv[0] + (du || 0), uv[1] + (dv || 0)];
    return uv;
  };

  /** Moves nodes, and keeps the edges on them that say where they go by position. */
  const moveTo = (moves: Map<number, XY>): Change | null => {
    const names = namer();
    const edits: Edit[] = [];
    for (const n of flow.nodes) {
      const uv = moves.get(n.item.i);
      if (!uv) continue;
      if (n.position) edits.push({ from: n.position.from, to: n.position.to, insert: point(uv) });
      else {
        const at = n.call.inside?.from ?? n.call.to;
        edits.push({ from: at, to: at, insert: `${point(uv)}${n.call.args.length ? ", " : ""}` });
      }
    }
    if (!edits.length) return null;
    for (const e of flow.edges) {
      const at = spots(flow, e, uvOf);
      const loose = at.some(
        (s, k) => s.node && moves.has(s.node.item.i) && e.ends[k]?.type !== "name",
      );
      const steps =
        e.ends.some((x) => x.type === "steps") &&
        at.some((s) => s.node && moves.has(s.node.item.i));
      if (!loose && !steps) continue;
      if (at.some((s) => !s.node && !s.uv)) continue;
      edits.push(
        ...setPlaces(
          text,
          e,
          at.map((s) =>
            s.node
              ? refer(names, e, s.node, moves.get(s.node.item.i) ?? uvOf(s.node))
              : point(s.uv ?? [0, 0]),
          ),
        ),
      );
    }
    return { edits: [...edits, ...names.edits], select: [...moves.keys()] };
  };

  const boxOf = (i: number) => geometry.items[i]?.box ?? null;
  const outline = (i: number) => geometry.items[i]?.paths ?? [];
  const nodeBox = (n: FlowNode): [XY, XY] => {
    const p = placed(n);
    if (!p)
      return (
        boxOf(n.item.i) ?? [
          [0, 0],
          [0, 0],
        ]
      );
    return [
      [p.pos[0] + p.low[0], p.pos[1] + p.low[1]],
      [p.pos[0] + p.high[0], p.pos[1] + p.high[1]],
    ];
  };
  const endsOf = (e: FlowEdge) => {
    const at = spots(flow, e, uvOf);
    const points = at.map((s) => (s.node ? centerOf(s.node) : s.uv ? world(s.uv) : null));
    return { at, points };
  };

  /** The middle of the drawn line. */
  const middle = (e: FlowEdge): XY | null => {
    const { points } = endsOf(e);
    const [a, b] = points;
    if (points.length !== 2 || !a || !b || named(e.call, "corner")) return null;
    const bend = number(named(e.call, "bend"), "deg") ?? 0;
    const half = distance(a, b) / 2;
    if (!half) return null;
    const h = half * Math.tan((bend * Math.PI) / 360);
    const [dx, dy] = sub(b, a);
    return [(a[0] + b[0]) / 2 - (dy / half / 2) * h, (a[1] + b[1]) / 2 + (dx / half / 2) * h];
  };
  const bent = (a: XY, b: XY, m: XY): Path => {
    // Close enough to an arc through the three points.
    const c: XY = [2 * m[0] - (a[0] + b[0]) / 2, 2 * m[1] - (a[1] + b[1]) / 2];
    const at = (p: XY): XY => [p[0] + ((c[0] - p[0]) * 2) / 3, p[1] + ((c[1] - p[1]) * 2) / 3];
    return [a, false, [["c", at(a), at(b), b]]];
  };

  const move = (items: number[], from: XY, to: XY, free: boolean): Gesture => {
    const nodes = flow.nodes.filter((n) => items.includes(n.item.i) && uvOf(n));
    const lead = nodes[0];
    if (!lead) return NOTHING;
    const start = uvOf(lead) ?? [0, 0];
    const center = centerOf(lead);
    const uv = round(cell([center[0] + to[0] - from[0], center[1] + to[1] - from[1]]), free);
    const by: XY = [uv[0] - start[0], uv[1] - start[1]];
    const shift = sub(world(uv), center);
    if (!by[0] && !by[1]) return { change: null, shift: [0, 0] };
    const moves = new Map(
      nodes.map((n) => {
        const [u, v] = uvOf(n) ?? [0, 0];
        return [n.item.i, [u + by[0], v + by[1]] as XY];
      }),
    );
    // Lines to the neighbors, as long as Typst has not drawn them yet.
    const paths = flow.edges.flatMap((e): Path[] => {
      const { at, points } = endsOf(e);
      if (!at.some((s) => s.node && moves.has(s.node.item.i))) return [];
      const next = points.map((p, k) => {
        const n = at[k]?.node;
        return p && n && moves.has(n.item.i) ? ([p[0] + shift[0], p[1] + shift[1]] as XY) : p;
      });
      return next.every((p) => p !== null) && next.length > 1 ? [line(...next)] : [];
    });
    return { change: moveTo(moves), shift, paths };
  };

  return {
    flow,
    figure,
    geometry,
    guides: { x: grid.x, y: grid.y },
    selectable: (i) => Boolean(boxOf(i)),
    connects: (i) => nodeAt(i) !== null,
    snap: (p, free) => world(round(cell(p), free)),
    cell,
    world,
    aids: () => [],
    outline: (i) => {
      const paths = outline(i);
      if (!nodeAt(i)) return paths;
      const size = (p: Path) => {
        const at = flatten(p);
        const [x, y] = [at.map((q) => q[0]), at.map((q) => q[1])];
        return (Math.max(...x) - Math.min(...x)) * (Math.max(...y) - Math.min(...y));
      };
      return paths.length ? [paths.reduce((a, b) => (size(b) > size(a) ? b : a))] : [];
    },
    handles: (i) => {
      const n = nodeAt(i);
      if (n && uvOf(n)) {
        const [[x0, y0], [x1, y1]] = nodeBox(n);
        const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2];
        const g = 0.45;
        const plus = (id: string, at: XY, label: string) =>
          ({ id, at, look: "plus", label: `Add a connected box ${label}` }) as const;
        // Where an arrow already leaves in that direction, it would cover the arrow.
        const [u, v] = uvOf(n) ?? [0, 0];
        const used = flow.edges.flatMap((e): string[] => {
          const at = spots(flow, e, uvOf);
          const other = at[0]?.node === n ? at[1] : at.at(-1)?.node === n ? at.at(-2) : null;
          const to = other && (other.node ? uvOf(other.node) : other.uv);
          if (!to || (to[0] !== u && to[1] !== v)) return [];
          return [to[0] < u ? "left" : to[0] > u ? "right" : to[1] < v ? "up" : "down"];
        });
        return [
          plus("up", [cx, y1 + g], "above"),
          plus("right", [x1 + g, cy], "to the right"),
          plus("down", [cx, y0 - g], "below"),
          plus("left", [x0 - g, cy], "to the left"),
        ].filter((h) => !used.includes(h.id));
      }
      const e = edgeAt(i);
      if (!e) return [];
      const { points } = endsOf(e);
      const [a, b] = [points[0], points.at(-1)];
      if (points.length < 2 || !a || !b) return [];
      const path = outline(i)[0];
      // At the drawn ends, not in the middle of the boxes.
      const drawn = path && !path[1] ? [path[0], path[2].at(-1)?.at(-1) as XY | undefined] : [];
      const m = middle(e);
      return [
        { id: "start", at: drawn[0] ?? a, look: "point", label: "Start of the arrow" },
        { id: "end", at: drawn[1] ?? b, look: "point", label: "End of the arrow" },
        ...(m ? [{ id: "bend", at: m, look: "bend", label: "Bend the arrow" } as const] : []),
      ];
    },
    move,
    nudge: (items, dx, dy, fine) => {
      const k = fine ? 0.1 : 0.5;
      const moves = new Map<number, XY>();
      for (const n of flow.nodes) {
        const uv = items.includes(n.item.i) ? uvOf(n) : null;
        if (uv) moves.set(n.item.i, [uv[0] + dx * k, uv[1] - dy * k]);
      }
      return moves.size ? moveTo(moves) : null;
    },
    press: (i, handle) => {
      const n = nodeAt(i);
      const by = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[handle];
      return n && by ? grow(n, beside(n, by as XY)) : null;
    },
    drag: (i, handle, to, free, over) => {
      const n = nodeAt(i);
      if (n) {
        const from = centerOf(n);
        const target = nodeAt(over);
        const uv = round(cell(to), free);
        const near = target ? centerOf(target) : world(uv);
        if (target && target.item.i === n.item.i) return { change: null, over: null };
        if (target) {
          const kind = kindOf(n);
          const { code, edits } = connect(n, target, ARROWS[NEXT_ARROW[kind] ?? "arrow"] ?? ARROW);
          return { paths: [line(from, near)], over, change: finish(edits, [code]) };
        }
        return { paths: [line(from, near), around(near)], change: grow(n, uv) };
      }
      const e = edgeAt(i);
      if (!e) return NOTHING;
      const { at, points } = endsOf(e);
      const [a, b] = [points[0], points.at(-1)];
      if (!a || !b) return NOTHING;
      if (handle === "bend") {
        const half = distance(a, b) / 2;
        const [dx, dy] = sub(b, a);
        const mid: XY = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        const h = ((to[0] - mid[0]) * -dy + (to[1] - mid[1]) * dx) / (2 * half);
        const step = free ? 1 : 5;
        let bend = Math.round((Math.atan(h / half) * 360) / Math.PI / step) * step;
        bend = Math.max(-150, Math.min(150, Math.abs(bend) < 8 && !free ? 0 : bend));
        const k = Math.tan((bend * Math.PI) / 360) / 2;
        const m: XY = [mid[0] - dy * k, mid[1] + dx * k];
        const edits = setArg(text, e.call, "bend", bend ? `${bend}deg` : null);
        return {
          paths: [bent(a, b, m)],
          change: edits.length ? { edits, select: [i] } : null,
        };
      }
      const first = handle === "start";
      const target = nodeAt(over);
      const uv = round(cell(to), free);
      const near = target ? centerOf(target) : world(uv);
      const names = namer();
      const next = at.map((s, k) =>
        k === (first ? 0 : at.length - 1)
          ? target
            ? refer(names, e, target)
            : point(uv)
          : s.node
            ? refer(names, e, s.node)
            : point(s.uv ?? [0, 0]),
      );
      const known = at.every((s, k) => s.node || s.uv || k === (first ? 0 : at.length - 1));
      const other = first ? at.at(-1) : at[0];
      const loops = target && other?.node?.item.i === target.item.i;
      return {
        paths: [first ? line(near, b) : line(a, near)],
        over: target ? over : null,
        change:
          known && !loops
            ? { edits: [...setPlaces(text, e, next), ...names.edits], select: [i] }
            : null,
      };
    },
    place: (tool, places, free, over) => {
      const [a, b] = places;
      if (!a) return NOTHING;
      const look = ARROWS[tool];
      if (look) {
        const from = nodeAt(over[0] ?? null);
        const to = nodeAt(over[1] ?? null);
        const start = from ? centerOf(from) : world(round(cell(a), free));
        if (!b) return { change: null, over: from ? (over[0] ?? null) : null };
        const end = to ? centerOf(to) : world(round(cell(b), free));
        const shown = { paths: [line(start, end)], over: to ? (over[1] ?? null) : null };
        if (from && to) {
          const { code, edits } = connect(from, to, look);
          return { ...shown, change: finish(edits, [code]) };
        }
        if (same(start, end)) return { ...shown, change: null };
        const names = namer();
        const code = edgeCode(
          from ? names.of(from) : point(round(cell(a), free)),
          to ? names.of(to) : point(round(cell(b), free)),
          look,
        );
        return { ...shown, change: finish(names.edits, [code]) };
      }
      const uv = round(cell(a), free);
      const [name = "n"] = freeNames(flow, 1, tool === "state" || tool === "accepting" ? "q" : "n");
      return { paths: [around(world(uv))], change: finish([], [nodeCode(tool, uv, name)]) };
    },
    remove: (items) => {
      const gone = new Set(items);
      for (const e of flow.edges)
        if (spots(flow, e, uvOf).some((s) => s.node && items.includes(s.node.item.i)))
          gone.add(e.item.i);
      return { edits: remove(figure, [...gone]), select: [] };
    },
    duplicate: (items) => {
      const nodes = flow.nodes.filter((n) => items.includes(n.item.i) && uvOf(n));
      if (!nodes.length) return null;
      const names = freeNames(flow, nodes.length);
      const width =
        Math.max(...nodes.map((n) => uvOf(n)?.[0] ?? 0)) -
        Math.min(...nodes.map((n) => uvOf(n)?.[0] ?? 0)) +
        1;
      const codes = nodes.map((n, k) => {
        const [u, v] = uvOf(n) ?? [0, 0];
        return copyOf(n, [u + width, v], names[k] ?? "n");
      });
      const known = new Map(nodes.map((n, k) => [n.item.i, names[k] ?? "n"]));
      // Arrows between the copied boxes come along.
      for (const e of flow.edges) {
        const at = spots(flow, e, uvOf);
        if (!at.every((s) => s.node && known.has(s.node.item.i))) continue;
        const next = setPlaces(
          text,
          e,
          at.map((s) => `<${known.get(s.node?.item.i ?? -1)}>`),
        );
        codes.push(splice(e.item, next));
      }
      return finish(
        [],
        codes,
        nodes.map((_, k) => figure.items.length + k),
      );
    },
  };

  function copyOf(n: FlowNode, uv: XY, name: string) {
    const edits: Edit[] = n.position
      ? [{ from: n.position.from, to: n.position.to, insert: point(uv) }]
      : [];
    const free = positional(n.call).find((a) => a.value.type === "label");
    if (free) edits.push({ from: free.from, to: free.to, insert: `<${name}>` });
    else edits.push(...setArg(text, n.call, "name", `<${name}>`));
    return splice(n.item, edits);
  }
  /** An item's code with changes inside it. */
  function splice(item: Item, edits: Edit[]) {
    let out = item.code;
    for (const e of [...edits].sort((a, b) => b.from - a.from))
      out = out.slice(0, e.from - item.from) + e.insert + out.slice(e.to - item.from);
    return out;
  }
  function around([x, y]: XY): Path {
    return box([x - 0.6, y - 0.32], [x + 0.6, y + 0.32]);
  }
}

/** Which of the kinds in the palette a node belongs to. */
export function kindOf(n: FlowNode): string {
  const c = readClass(n.body);
  if (c) return c.stereotype ? "interface" : "class";
  const stroke = named(n.call, "stroke");
  if (n.shape === "circle") return named(n.call, "extrude") ? "accepting" : "state";
  if (stroke?.code === "none") return n.body?.value.type === "math" ? "formula" : "text";
  return (
    { pill: "terminal", diamond: "decision", parallelogram: "io", cylinder: "data" }[n.shape] ??
    "step"
  );
}

export const setLabel = (src: string, n: FlowNode, markup: string): Edit[] | null => {
  const code = contentOf(markup);
  if (code === null) return null;
  if (n.body) return [{ from: n.body.value.from, to: n.body.value.to, insert: code }];
  if (n.position) return [{ from: n.position.to, to: n.position.to, insert: `, ${code}` }];
  return setArg(src, n.call, "body", code);
};
export const setEdgeLabel = (src: string, e: FlowEdge, markup: string): Edit[] | null => {
  const code = markup.trim() ? contentOf(markup) : "";
  if (code === null) return null;
  if (e.label)
    return code
      ? [{ from: e.label.value.from, to: e.label.value.to, insert: code }]
      : dropArgs(src, e.call, [e.label]);
  if (!code) return [];
  const last = e.marks?.name === null ? e.marks.to : Math.max(0, ...e.places.map((p) => p.to));
  return last
    ? [{ from: last, to: last, insert: `, ${code}` }]
    : setArg(src, e.call, "label", code);
};
export const labelOf = (a: Arg | null) => markupOf(a?.value);
