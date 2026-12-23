import type { SyntaxNode, Tree } from "@lezer/common";
import { typst_lezer } from "codemirror-lang-typst/lezer";

/**
 * Reads calls in Typst source and changes them in place. Everything that is
 * not touched keeps its exact text: comments, layout, and options this editor
 * knows nothing about.
 */
export interface Edit {
  from: number;
  to: number;
  insert: string;
}
export interface Span {
  from: number;
  to: number;
}

type Content = { type: "content"; text: string };
export type Value = Span & { code: string } & (
    | { type: "number"; value: number; unit: string }
    | { type: "string"; value: string }
    | { type: "label"; value: string }
    | { type: "word"; value: string }
    | { type: "array"; items: Value[] }
    | { type: "dict"; entries: Record<string, Value> }
    | Content
    | { type: "math"; text: string }
    | { type: "other" }
  );

export interface Arg extends Span {
  name: string | null;
  value: Value;
}
export interface Call extends Span {
  /** As written, such as "cetz.draw.line". */
  callee: string;
  args: Arg[];
  /** Just inside the parentheses. Null for `f[…]`. */
  inside: Span | null;
}

const parser = typst_lezer().language.parser;
export const parse = (text: string): Tree => parser.parse(text);

export function children(node: SyntaxNode): SyntaxNode[] {
  const out: SyntaxNode[] = [];
  for (let c = node.firstChild; c; c = c.nextSibling) out.push(c);
  return out;
}
const SILENT = new Set([
  "Space",
  "Parbreak",
  "LineComment",
  "BlockComment",
  "Comma",
  "Semicolon",
  "LeftParen",
  "RightParen",
  "LeftBrace",
  "RightBrace",
  "LeftBracket",
  "RightBracket",
  "Dollar",
]);
/** The children that mean something. */
export const parts = (node: SyntaxNode) => children(node).filter((c) => !SILENT.has(c.name));

const NUMBER = /^([+-]?)\s*(\d+(?:\.\d*)?(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?)([a-z%]*)$/i;

export function readValue(src: string, node: SyntaxNode): Value {
  const at = { from: node.from, to: node.to, code: src.slice(node.from, node.to) };
  switch (node.name) {
    case "Int":
    case "Float":
    case "Numeric":
    case "Unary": {
      const m = NUMBER.exec(at.code);
      if (!m) break;
      const value = Number(m[2]) * (m[1] === "-" ? -1 : 1);
      return { ...at, type: "number", value, unit: m[3] ?? "" };
    }
    case "Str":
      return { ...at, type: "string", value: unquote(at.code) };
    case "Label":
      return { ...at, type: "label", value: at.code.slice(1, -1) };
    case "Ident":
    case "None":
    case "Auto":
    case "Bool":
      return { ...at, type: "word", value: at.code };
    case "Parenthesized": {
      const inner = parts(node);
      if (inner.length === 1 && inner[0]) return { ...readValue(src, inner[0]), ...at };
      break;
    }
    case "Array":
      if (parts(node).some((c) => c.name === "Spread")) break;
      return { ...at, type: "array", items: parts(node).map((c) => readValue(src, c)) };
    case "Dict": {
      const entries: Record<string, Value> = {};
      for (const c of parts(node)) {
        const [key, value] = c.name === "Named" ? parts(c).filter((x) => x.name !== "Colon") : [];
        if (!key || !value) return { ...at, type: "other" };
        entries[src.slice(key.from, key.to)] = readValue(src, value);
      }
      return { ...at, type: "dict", entries };
    }
    case "ContentBlock":
      return { ...at, type: "content", text: at.code.slice(1, -1) };
    case "Equation":
      return { ...at, type: "math", text: at.code };
  }
  return { ...at, type: "other" };
}

export function readCall(src: string, node: SyntaxNode): Call | null {
  if (node.name !== "FuncCall") return null;
  const [callee, args] = parts(node);
  if (!callee || !args || args.name !== "Args") return null;
  const all = children(args);
  const open = all.find((c) => c.name === "LeftParen");
  const close = all.findLast((c) => c.name === "RightParen");
  if (open && (!close || args.toString().includes("⚠"))) return null;
  return {
    from: node.from,
    to: node.to,
    callee: src.slice(callee.from, callee.to),
    inside: open && close ? { from: open.to, to: close.from } : null,
    args: parts(args)
      .filter((c) => c.name !== "⚠")
      .map((c) => {
        const [key, value] =
          c.name === "Named" ? parts(c).filter((x) => x.name !== "Colon") : [null, c];
        return {
          from: c.from,
          to: c.to,
          name: key ? src.slice(key.from, key.to) : null,
          value: value ? readValue(src, value) : { ...emptyAt(c.to), type: "other" as const },
        };
      }),
  };
}
const emptyAt = (at: number) => ({ from: at, to: at, code: "" });

/** The last part of "cetz.draw.line". */
export const lastName = (callee: string) => callee.slice(callee.lastIndexOf(".") + 1);

export const named = (call: Call, name: string) => call.args.find((a) => a.name === name)?.value;
export const positional = (call: Call) => call.args.filter((a) => a.name === null);

export const isWord = (v: Value | undefined, word: string) =>
  v?.type === "word" && v.value === word;
export const number = (v: Value | undefined, unit = "") =>
  v?.type === "number" && v.unit === unit ? v.value : null;
/** Lengths as Typst points. `em` counts as the size of the text around the figure. */
export function points(v: Value | undefined, em = 11): number | null {
  if (v?.type !== "number") return null;
  const per = { pt: 1, mm: 72 / 25.4, cm: 72 / 2.54, in: 72, em }[v.unit];
  return per === undefined ? null : v.value * per;
}

// ── Writing ──────────────────────────────────────────────────────────────

/** Three decimals at most, without trailing zeros. */
export const digits = (n: number) => String(Number(n.toFixed(3)) || 0);
export const point = ([x, y]: readonly [number, number]) => `(${digits(x)}, ${digits(y)})`;

const ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r" };
const unquote = (s: string) =>
  s
    .slice(1, -1)
    .replace(/\\(?:u\{([0-9a-f]+)\}|(.))/gi, (_, hex?: string, c?: string) =>
      hex ? String.fromCodePoint(Number.parseInt(hex, 16)) : (ESCAPES[c ?? ""] ?? c ?? ""),
    );
export const quote = (s: string) =>
  `"${s.replace(/[\\"]/g, "\\$&").replaceAll("\n", "\\n").replaceAll("\t", "\\t")}"`;

export function apply(text: string, edits: Edit[]) {
  let out = text;
  for (const e of [...edits].sort((a, b) => b.from - a.from || b.to - a.to))
    out = out.slice(0, e.from) + e.insert + out.slice(e.to);
  return out;
}

/** Takes some things out of a list, with their commas, and their lines if those become empty. */
export function drop(src: string, inside: Span, all: Span[], gone: Span[]): Edit[] {
  let kept = false;
  return all.flatMap((span, n) => {
    if (!gone.includes(span)) {
      kept = true;
      return [];
    }
    const comma = /^\s*,/.exec(src.slice(span.to, inside.to))?.[0].length ?? 0;
    const line = src.lastIndexOf("\n", span.from - 1) + 1;
    const end = src.indexOf("\n", span.to + comma);
    const alone =
      line > inside.from &&
      end >= 0 &&
      end < inside.to &&
      !src.slice(line, span.from).trim() &&
      // A comment behind it goes with it.
      /^\s*(?:\/\/.*)?$/.test(src.slice(span.to + comma, end));
    if (alone) return { from: line, to: end + 1, insert: "" };
    const before = all[n - 1];
    if (kept && before) return { from: before.to, to: span.to, insert: "" };
    return { from: span.from, to: all[n + 1]?.from ?? span.to + comma, insert: "" };
  });
}

/** Sets a named argument, or takes it away. */
export function setArg(src: string, call: Call, name: string, code: string | null): Edit[] {
  const arg = call.args.find((a) => a.name === name);
  if (arg && code !== null)
    return arg.value.code === code
      ? []
      : [{ from: arg.value.from, to: arg.value.to, insert: code }];
  if (arg) return dropArgs(src, call, [arg]);
  if (code === null) return [];
  return [addArg(call, `${name}: ${code}`)];
}

/** Puts an argument at the end of a call. */
export function addArg(call: Call, code: string): Edit {
  if (!call.inside) {
    const at = call.args[0]?.from ?? call.to;
    return { from: at, to: at, insert: `(${code})` };
  }
  const { inside } = call;
  const last = call.args.findLast((a) => a.to <= inside.to);
  return last
    ? { from: last.to, to: last.to, insert: `, ${code}` }
    : { from: inside.from, to: inside.from, insert: code };
}

export const dropArgs = (src: string, call: Call, gone: Arg[]) =>
  drop(src, call.inside ?? call, call.args, gone);

/** Several named arguments of one call at once. */
export function setArgs(
  src: string,
  call: Call,
  values: Record<string, string | null>,
  /** Arguments without a name that have to go as well. */
  also: Arg[] = [],
): Edit[] {
  const edits: Edit[] = [];
  const added: string[] = [];
  const gone = [...also];
  for (const [name, code] of Object.entries(values)) {
    const arg = call.args.find((a) => a.name === name);
    if (code === null) arg && gone.push(arg);
    else if (arg) edits.push(...setArg(src, call, name, code));
    else added.push(`${name}: ${code}`);
  }
  edits.push(...dropArgs(src, call, gone));
  if (added.length) edits.push(addArg(call, added.join(", ")));
  return edits;
}

// ── Labels ───────────────────────────────────────────────────────────────

/** What a person types for a piece of content: Typst markup, with real line breaks. */
export function markupOf(v: Value | undefined): string | null {
  if (!v) return "";
  if (v.type === "math") return v.text;
  if (v.type === "string") return v.value;
  if (v.type === "word" && v.value === "none") return "";
  if (v.type !== "content") return null;
  const lines = v.text.trim().split(/[ \t]*\n[ \t]*/);
  // Lists, headings and paragraphs are more than a label.
  if (lines.slice(1).some((l) => !l || /^[-+/=]+\s|^\d+\.\s/.test(l))) return null;
  // A backslash at the end of a word breaks the line. Line breaks in the source do not.
  return lines
    .join(" ")
    .replace(/[ \t]*(?<!\\)\\(?:\s+|$)/g, "\n")
    .replace(/^\\([-+/=])/gm, "$1");
}

/** The other way round. Null if the markup is not complete, such as `$x`. */
export function contentOf(markup: string): string | null {
  const text = markup.trim();
  if (/^\$[^$]*\$$/.test(text) && isWhole(text)) return text;
  // A dash or plus at the start would begin a list.
  const lines = text.split("\n").map((l) => l.replace(/^([-+/=])(?=\s)/, "\\$1"));
  const code = `[${lines.join(" \\ ")}]`;
  return isWhole(`#${code}`) ? code : null;
}
function isWhole(code: string) {
  const tree = parse(code);
  let ok = true;
  tree.iterate({
    enter: (n) => {
      if (n.type.isError) ok = false;
    },
  });
  const wanted = code.startsWith("#") ? 1 : 0;
  const node = children(tree.topNode)[wanted];
  return ok && node !== undefined && node.to === code.length;
}
/** Whether a piece of code can stand where a value is expected. */
export const isExpression = (code: string) => {
  if (!code.trim() || code.trim() !== code) return false;
  const tree = parse(`#(${code})`);
  let ok = true;
  tree.iterate({
    enter: (n) => {
      if (n.type.isError) ok = false;
    },
  });
  const [, node] = children(tree.topNode);
  return ok && node !== undefined && node.to === code.length + 3;
};

/** Text that has to appear exactly as typed. */
export const plain = (text: string) =>
  text.replace(/[\\#$*_`~@<>[\]"']/g, "\\$&").replace(/^([-+/=])/, "\\$1");
export const unplain = (markup: string) => markup.trim().replace(/\\([^\sA-Za-z0-9])/g, "$1");
