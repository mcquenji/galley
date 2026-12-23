import {
  type Arg,
  type Call,
  children,
  type Edit,
  named,
  parse,
  positional,
  readCall,
  readValue,
  setArg,
  setArgs,
  type Value,
} from "./code";
import { type Figure, type Item, prepend } from "./figure";
import { formulaCode, formulaText, numberText, readFormula } from "./formula";

/** Reads and changes plots that lilaq draws. There is no canvas for them, only forms. */

export type SeriesKind = "function" | "line" | "points" | "bars" | "stems" | "area";
export interface SeriesType {
  name: string;
  /** lilaq's function. */
  fn: string;
  /** What lilaq calls the color. */
  color: "color" | "fill";
  /** Options that mean the same after another kind was chosen. */
  options: string[];
}
const COMMON = ["label", "clip", "z-index", "use-cycle"];
export const SERIES: Record<SeriesKind, SeriesType> = {
  function: { name: "Function", fn: "plot", color: "color", options: [] },
  line: {
    name: "Line",
    fn: "plot",
    color: "color",
    options: [...COMMON, "xerr", "yerr", "mark", "mark-size", "stroke", "step", "smooth"],
  },
  points: { name: "Points", fn: "scatter", color: "color", options: [...COMMON, "xerr", "yerr"] },
  bars: { name: "Bars", fn: "bar", color: "fill", options: COMMON },
  stems: {
    name: "Stems",
    fn: "stem",
    color: "color",
    options: [...COMMON, "mark", "mark-size", "stroke", "base"],
  },
  area: { name: "Area", fn: "fill-between", color: "fill", options: [...COMMON, "step", "smooth"] },
};
const KINDS: Record<string, SeriesKind> = {
  plot: "line",
  scatter: "points",
  bar: "bars",
  stem: "stems",
  "fill-between": "area",
};

/** Cells as code. An empty one is `float.nan`, which lilaq leaves out. */
export type Row = [string, string];
export const EMPTY = "float.nan";

export interface Series {
  item: Item;
  call: Call;
  kind: SeriesKind;
  x: Arg;
  y: Arg;
  /** The numbers, if they are written out. */
  rows: Row[] | null;
  /** For functions: the formula, unless it is code that only its writer understands. */
  curve: Curve | null;
}
export interface Curve {
  variable: string;
  formula: string | null;
  from: string;
  to: string;
  count: number;
}

const readCode = (code: string) => {
  const src = `#${code}`;
  const [, node] = children(parse(src).topNode);
  return node && node.to === src.length ? { src, node } : null;
};
const readCallCode = (code: string) => {
  const r = readCode(code);
  return r && readCall(r.src, r.node);
};

export function readSeries(item: Item): Series | null {
  const { call, fn } = item;
  if (!call) return null;
  const [x, y] = positional(call);
  if (!x || !y) return null;
  if (fn === "plot-function" || fn === "plot") {
    const curve = readCurve(x.value, y.value, named(call, "samples"));
    if (curve) return { item, call, kind: "function", x, y, rows: null, curve };
  }
  const kind = KINDS[fn];
  if (!kind) return null;
  const [xs, ys] = [cells(x.value), cells(y.value)];
  const rows =
    xs && ys
      ? Array.from(
          { length: Math.max(xs.length, ys.length) },
          (_, i): Row => [xs[i] ?? EMPTY, ys[i] ?? EMPTY],
        )
      : null;
  return { item, call, kind, x, y, rows, curve: null };
}
function cells(v: Value): string[] | null {
  if (/^\(\s*\)$/.test(v.code)) return [];
  if (v.type !== "array") return null;
  return v.items.every((i) => i.code === EMPTY || numberText(i.code) !== null)
    ? v.items.map((i) => i.code)
    : null;
}

function readCurve(x: Value, y: Value, samples: Value | undefined): Curve | null {
  let ends: Pick<Curve, "from" | "to" | "count">;
  if (x.type === "array" && x.items[0] && x.items[1] && x.items.length === 2) {
    const count = samples?.type === "number" ? samples.value : 200;
    ends = { from: x.items[0].code, to: x.items[1].code, count };
  } else {
    const range = readCallCode(x.code);
    if (!range || !/(?:^|\.)linspace$/.test(range.callee)) return null;
    const [from, to] = positional(range);
    const num = named(range, "num");
    if (!from || !to || (num && num.type !== "number")) return null;
    const count = num?.type === "number" ? num.value : 50;
    ends = { from: from.value.code, to: to.value.code, count };
  }
  const own = /^calc\.([a-z]+)$/.exec(y.code);
  const m = /^\(?\s*([a-z]+)\s*\)?\s*=>\s*([\s\S]+)$/i.exec(y.code);
  const variable = m?.[1] ?? "x";
  const body = own ? `${own[1]}(x)` : m?.[2];
  if (body === undefined) return x.type === "array" ? null : { ...ends, variable, formula: null };
  const f = readFormula(body, variable);
  return { ...ends, variable, formula: f && formulaText(f) };
}

/** Null while the formula is not complete. */
export function setFormula({ y, curve }: Series, text: string): Edit[] | null {
  const variable = curve?.variable ?? "x";
  const f = readFormula(text, variable);
  if (!f) return null;
  const insert = `${variable} => ${formulaCode(f, variable)}`;
  return [{ from: y.value.from, to: y.value.to, insert }];
}
export function setRange(f: Figure, s: Series, change: Partial<Curve>): Edit[] {
  if (!s.curve) return [];
  const { from, to, count } = { ...s.curve, ...change };
  const at = { from: s.x.value.from, to: s.x.value.to };
  if (s.x.value.type === "array")
    return [
      { ...at, insert: `(${from}, ${to})` },
      ...setArg(f.text, s.call, "samples", count === 200 ? null : `${count}`),
    ];
  const range = readCallCode(s.x.value.code);
  return range ? [{ ...at, insert: `${range.callee}(${from}, ${to}, num: ${count})` }] : [];
}

const list = (codes: string[]) => `(${codes.join(", ")}${codes.length === 1 ? "," : ""})`;
export function setRows({ x, y }: Series, rows: Row[]): Edit[] {
  let end = rows.length;
  while (end && rows[end - 1]?.every((c) => c === EMPTY)) end--;
  const kept = rows.slice(0, end);
  return [x, y].flatMap(({ value: { from, to, code } }, n) => {
    const insert = list(kept.map((r) => r[n] ?? EMPTY));
    return insert === code ? [] : [{ from, to, insert }];
  });
}
/** Changes one number and leaves the others as they are written. */
export function setCell(s: Series, row: number, column: 0 | 1, code: string): Edit[] {
  const rows = [...(s.rows ?? [])];
  const old = rows[row] ?? [EMPTY, EMPTY];
  const next: Row = column ? [old[0], code] : [code, old[1]];
  rows[row] = next;
  const { value } = column ? s.y : s.x;
  const cell = value.type === "array" ? value.items[row] : undefined;
  if (cell && next.some((c) => c !== EMPTY))
    return [{ from: cell.from, to: cell.to, insert: code }];
  return setRows(s, rows);
}

/** Numbers that were copied from a spreadsheet or a text file. */
export function readTable(text: string): string[][] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const mark = [/\t/, /\s*;\s*/, /\s*,\s+|\s+/, /,/].find((r) =>
    lines.some((l) => r.test(l.trim())),
  );
  const rows = lines.map((l) => (mark && mark.source !== "\\t" ? l.trim() : l).split(mark ?? "\n"));
  const codes = rows.map((r) =>
    r.map((c) => {
      const plain = c.trim().replace(/^([+-]?\d+),(\d+(?:e[+-]?\d+)?)$/i, "$1.$2");
      return /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(plain)
        ? plain
            .replace(/^\+/, "")
            .replace(/^(-?)\./, "$10.")
            .replace(/\.(?=e|$)/i, "")
        : EMPTY;
    }),
  );
  // The first line often names the columns.
  return codes[0]?.every((c) => c === EMPTY) ? codes.slice(1) : codes;
}

/** Puts a table into the rows, starting at a cell. */
export function paste(rows: Row[], table: string[][], row: number, column: 0 | 1): Row[] {
  const out = [...rows];
  const wide = table.some((r) => r.length > 1);
  table.forEach((cells, i) => {
    const old = out[row + i] ?? [EMPTY, EMPTY];
    const [a = EMPTY, b = EMPTY] = cells;
    out[row + i] = wide ? [a, b] : column ? [old[0], a] : [a, old[1]];
  });
  return out;
}

// ── New data, and other kinds ────────────────────────────────────────────

/** What a function is called in this file. Null if it was not imported. */
export function local({ source }: Figure, name: string) {
  if (source.module) return `${source.module}.${name}`;
  if (source.names === "*") return name;
  return Object.entries(source.names).find(([, n]) => n === name)?.[0] ?? null;
}
export const canAdd = (f: Figure, kind: SeriesKind) =>
  local(f, SERIES[kind].fn) !== null && (kind !== "function" || local(f, "linspace") !== null);

export function newSeries(f: Figure, kind: SeriesKind): string {
  const fn = local(f, SERIES[kind].fn);
  const all = f.items.flatMap((i) => readSeries(i) ?? []);
  if (kind === "function") {
    const like = all.findLast((s) => s.curve)?.curve;
    const [from, to] = like ? [like.from, like.to] : ["-5", "5"];
    const formulas = ["calc.sin(x)", "calc.cos(x)", "calc.pow(x, 2) / 10", "x / 2"];
    const used = all.filter((s) => s.curve).length;
    const range = `${local(f, "linspace")}(${from}, ${to}, num: 200)`;
    return `${fn}(${range}, x => ${formulas[used % formulas.length]}, mark: none)`;
  }
  // Beside data that is already there, so that both can be compared.
  const like = all.findLast((s) => s.rows?.length && s.rows.length <= 50)?.rows;
  const xs = like ? like.map((r) => r[0]) : ["0", "1", "2", "3"];
  const shape = [2, 4, 3, 5, 4, 6].map((n) => n + all.length);
  return `${fn}(${list(xs)}, ${list(xs.map((_, i) => `${shape[i % shape.length]}`))})`;
}

/** Shows the same data in another way. */
export function changeKind(f: Figure, s: Series, kind: SeriesKind): Edit[] {
  const fn = local(f, SERIES[kind].fn);
  if (!fn) return [];
  const [was, now] = [SERIES[s.kind], SERIES[kind]];
  const edits: Edit[] = [{ from: s.call.from, to: s.call.from + s.call.callee.length, insert: fn }];
  const gone: Record<string, null> = {};
  for (const arg of s.call.args) {
    if (arg.name === null || now.options.includes(arg.name)) continue;
    if (arg.name === was.color && arg.name === now.color) continue;
    if (arg.name === was.color)
      edits.push({ from: arg.from, to: arg.to, insert: `${now.color}: ${arg.value.code}` });
    else gone[arg.name] = null;
  }
  return [...edits, ...setArgs(f.text, s.call, gone)];
}

/** The colors that lilaq takes one after the other. */
export const CYCLE = [
  ["Blue", "3f90da"],
  ["Yellow", "ffa90e"],
  ["Red", "bd1f01"],
  ["Gray", "94a4a2"],
  ["Purple", "832db6"],
  ["Brown", "a96b59"],
  ["Orange", "e76300"],
  ["Sand", "b9ac70"],
  ["Slate", "717581"],
  ["Light blue", "92dadd"],
].map(([name = "", hex]) => ({ name, code: `rgb("#${hex}")` }));

/** Code of the color a series has without one of its own. Null if that is hard to tell. */
export function usualColor(f: Figure, item: number): string | null {
  const before = f.items[item]?.from ?? 0;
  if (named(f.call, "cycle") || f.setup.some((s) => s.from < before)) return null;
  let n = 0;
  for (const other of f.items.slice(0, item)) {
    if (!readSeries(other)) return null;
    if (named(other.call as Call, "use-cycle")?.code !== "false") n++;
  }
  return CYCLE[n % CYCLE.length]?.code ?? null;
}

// ── The plot as a whole ──────────────────────────────────────────────────

/** Sets an option of the plot. A new one goes above the data, on a line of its own. */
export function setOption(f: Figure, name: string, code: string | null): Edit[] {
  const { call, items, text } = f;
  if (code === null || named(call, name) || !items.length) return setArg(text, call, name, code);
  const first = items[0]?.from ?? 0;
  const line = text.slice(text.lastIndexOf("\n", first - 1) + 1, first);
  if (!line.trim()) return prepend(f, `${name}: ${code}`);
  return [{ from: first, to: first, insert: `${name}: ${code}, ` }];
}

/** Where an axis begins and ends. Null: wherever the data does. "own": other code. */
export function readLimits(v: Value | undefined): [string | null, string | null] | "own" {
  if (!v || v.code === "auto") return [null, null];
  if (v.type !== "array" || v.items.length !== 2) return "own";
  const [a, b] = v.items.map((i) => (i.code === "auto" ? null : i.code));
  return [a ?? null, b ?? null];
}
export const limitsCode = ([a, b]: [string | null, string | null]) =>
  a === null && b === null ? null : `(${a ?? "auto"}, ${b ?? "auto"})`;

export const LEGENDS: Record<string, string> = {
  "right top": "Top right",
  "left top": "Top left",
  "bottom right": "Bottom right",
  "bottom left": "Bottom left",
  beside: "Beside the plot",
  none: "None",
};
/** One of the places above. Null for others. */
export function readLegend(v: Value | undefined): string | null {
  if (!v || /^\(\s*:\s*\)$/.test(v.code)) return "right top";
  if (v.code === "none") return "none";
  if (v.type !== "dict") return null;
  const { position, dx, dy } = v.entries;
  if (!position) return dx || dy ? null : "right top";
  const place = position.code
    .split("+")
    .map((w) => w.trim())
    .sort()
    .join(" ");
  if (place === "horizon left" && dx?.code === "100%" && !dy) return "beside";
  return place in LEGENDS && !dx && !dy ? place : null;
}
export function legendCode(v: Value | undefined, place: string): string | null {
  if (place === "none") return "none";
  const others = v?.type === "dict" ? { ...v.entries } : {};
  for (const key of ["position", "dx", "dy"]) delete others[key];
  const parts = Object.entries(others).map(([k, o]) => `${k}: ${o.code}`);
  if (place === "beside") parts.unshift("position: left + horizon", "dx: 100%");
  else if (place !== "right top")
    parts.unshift(
      `position: ${place
        .split(" ")
        .sort((a) => (/top|bottom/.test(a) ? -1 : 1))
        .join(" + ")}`,
    );
  return parts.length ? `(${parts.join(", ")})` : null;
}

/** Names at 0, 1, 2 … instead of numbers. Null if the axis has something else. */
export function readNames(v: Value | undefined): Value[] | null {
  if (!v || /^\(\s*:?\s*\)$/.test(v.code)) return [];
  if (v.type !== "dict") return null;
  const { ticks } = v.entries;
  if (!ticks || ticks.code === "auto") return [];
  const inner = /^([\s\S]*\))\.enumerate\(\)$/.exec(ticks.code)?.[1];
  const r = inner && readCode(inner);
  const names = r && readValue(r.src, r.node);
  return names && names.type === "array" ? names.items : null;
}
export function namesCode(v: Value | undefined, names: string[]): string | null {
  const others = v?.type === "dict" ? { ...v.entries } : {};
  delete others.ticks;
  if (others.subticks?.code === "none") delete others.subticks;
  const parts = Object.entries(others).map(([k, o]) => `${k}: ${o.code}`);
  if (names.length) parts.unshift(`ticks: ${list(names)}.enumerate()`, "subticks: none");
  return parts.length ? `(${parts.join(", ")})` : null;
}

/** What went wrong while drawing, in terms of the form. */
export function plotProblem({ call }: Figure, error: string): string {
  const log = ["xscale", "yscale"].some((n) => named(call, n)?.code === '"log"');
  if (log && /strictly positive/.test(error))
    return "A log scale only has room for values above 0. Bars and stems begin at 0, so they need a linear one.";
  if (/strictly positive|square root of neg|divide by zero|not a real|must be between/.test(error))
    return `A formula has no value somewhere between From and To: ${error}.`;
  return error;
}
