import { points, type Value } from "./code";

/** Typst's color names as they look on paper. */
const NAMES: Record<string, string> = {
  black: "#000000",
  gray: "#aaaaaa",
  silver: "#dddddd",
  white: "#ffffff",
  navy: "#001f3f",
  blue: "#0074d9",
  aqua: "#7fdbff",
  teal: "#39cccc",
  eastern: "#239dad",
  purple: "#b10dc9",
  fuchsia: "#f012be",
  maroon: "#85144b",
  red: "#ff4136",
  orange: "#ff851b",
  yellow: "#ffdc00",
  olive: "#3d9970",
  green: "#2ecc40",
  lime: "#01ff70",
};

/** The same color for the screen, or null for code this editor cannot work out. */
export function css(code: string): string | null {
  const c = code.trim();
  if (NAMES[c]) return NAMES[c];
  const hex = /^rgb\("(#?)([0-9a-f]{3,8})"\)$/i.exec(c);
  if (hex) return `#${hex[2]}`;
  const luma = /^luma\((\d+)(%?)\)$/.exec(c);
  if (luma) {
    const v = luma[2] ? Math.round(Number(luma[1]) * 2.55) : Number(luma[1]);
    return `rgb(${v} ${v} ${v})`;
  }
  const mix = /^(.+)\.(lighten|darken)\((\d+)%\)$/.exec(c);
  const base = mix?.[1] ? css(mix[1]) : null;
  return mix && base
    ? `color-mix(in oklab, ${base}, ${mix[2] === "lighten" ? "white" : "black"} ${mix[3]}%)`
    : null;
}

export interface Swatch {
  name: string;
  code: string;
}
const HUES = ["red", "orange", "yellow", "green", "teal", "blue", "purple"];
const label = (s: string) => s[0]?.toUpperCase() + s.slice(1);

export const LINE_COLORS: Swatch[] = [
  { name: "Black", code: "black" },
  { name: "Gray", code: "gray" },
  { name: "Red", code: "red" },
  { name: "Orange", code: "orange" },
  { name: "Green", code: "olive" },
  { name: "Teal", code: "eastern" },
  { name: "Blue", code: "blue" },
  { name: "Purple", code: "purple" },
];
export const FILL_COLORS: Swatch[] = [
  { name: "White", code: "white" },
  { name: "Gray", code: "luma(235)" },
  ...HUES.map((h) => ({ name: label(h), code: `${h}.lighten(80%)` })),
];

export interface Stroke {
  /** Code of the color, or null for the usual one. */
  paint: string | null;
  thickness: string | null;
  dash: string | null;
}
const NONE: Stroke = { paint: null, thickness: null, dash: null };
const LENGTH = /^[+-]?[\d.]+(?:pt|mm|cm|in|em)$/;

/** Undefined: the usual line. Null: no line at all. "own": code only its writer understands. */
export function readStroke(v: Value | undefined): Stroke | null | undefined | "own" {
  if (!v) return undefined;
  if (v.type === "word" && v.value === "auto") return undefined;
  if (v.type === "word" && v.value === "none") return null;
  if (v.type === "number") return { ...NONE, thickness: v.code };
  if (v.type === "dict") {
    const out = { ...NONE };
    for (const [key, e] of Object.entries(v.entries)) {
      if (key === "paint" && css(e.code)) out.paint = e.code;
      else if (key === "thickness" && e.type === "number") out.thickness = e.code;
      else if (key === "dash" && e.type === "string") out.dash = e.value;
      else return "own";
    }
    return out;
  }
  if (css(v.code)) return { ...NONE, paint: v.code };
  const [a = "", b = "", more] = v.code.split("+").map((s) => s.trim());
  if (more === undefined && LENGTH.test(a) && css(b)) return { ...NONE, thickness: a, paint: b };
  if (more === undefined && LENGTH.test(b) && css(a)) return { ...NONE, thickness: b, paint: a };
  return "own";
}

/** The shortest way to write a line. Null if nothing about it is special. */
export function strokeCode({ paint, thickness, dash }: Stroke): string | null {
  if (dash) {
    const all = [paint && `paint: ${paint}`, thickness && `thickness: ${thickness}`];
    return `(${[...all, `dash: "${dash}"`].filter(Boolean).join(", ")})`;
  }
  if (paint && thickness) return `${thickness} + ${paint}`;
  return thickness ?? paint;
}

export const thicknessOf = (s: Stroke | null | undefined, usual: number) =>
  (s?.thickness && points({ ...numberOf(s.thickness) })) || usual;
function numberOf(code: string): Value {
  const m = /^([\d.]+)([a-z]+)$/.exec(code);
  return m
    ? { type: "number", value: Number(m[1]), unit: m[2] ?? "", code, from: 0, to: 0 }
    : { type: "other", code, from: 0, to: 0 };
}
