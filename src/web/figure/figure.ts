import type { SyntaxNode, Tree } from "@lezer/common";
import {
  addArg,
  type Call,
  children,
  dropArgs,
  type Edit,
  lastName,
  parse,
  parts,
  readCall,
  type Span,
} from "./code";

export type Package = "fletcher" | "cetz" | "zap" | "lilaq";

/** The version that new figures use, and the oldest one the visual editor understands. */
export const PACKAGES: Record<Package, { version: string; since: string; draws: string }> = {
  fletcher: { version: "0.6.0", since: "0.6.0", draws: "diagram" },
  cetz: { version: "0.5.3", since: "0.4.0", draws: "canvas" },
  zap: { version: "0.6.0", since: "0.5.0", draws: "circuit" },
  lilaq: { version: "0.7.0", since: "0.5.0", draws: "diagram" },
};

export interface PackageImport {
  pkg: Package;
  version: string;
  /** Where the version is written. */
  at: Span;
  /** The module's name in the file, if it has one. */
  module: string | null;
  /** Local names and what they are called in the package. "*" means all of them. */
  names: Record<string, string> | "*";
}
export interface Found extends Span {
  source: PackageImport;
}

const IMPORT = /^"@preview\/(fletcher|cetz|zap|lilaq):(\d+\.\d+\.\d+)"$/;
export const mentionsPackage = (text: string) =>
  /@preview\/(?:fletcher|cetz|zap|lilaq):/.test(text);

function readImport(read: (n: Span) => string, node: SyntaxNode): PackageImport | null {
  const [str, ...rest] = parts(node).filter((c) => c.name !== "Import");
  const m = str?.name === "Str" ? IMPORT.exec(read(str)) : null;
  if (!str || !m) return null;
  const pkg = m[1] as Package;
  const names: Record<string, string> = {};
  let module: string | null = null;
  let star = false;
  let renamed = false;
  for (const c of rest) {
    if (c.name === "As") renamed = true;
    else if (c.name === "Ident" && renamed) module = read(c);
    else if (c.name === "Star") star = true;
    else if (c.name === "ImportItems")
      for (const item of parts(c)) {
        const words = read(item).split(/\s+as\s+/);
        const from = words[0]?.trim() ?? "";
        names[(words[1] ?? lastName(from)).trim()] = lastName(from);
      }
  }
  if (!module && !star && !rest.some((c) => c.name === "ImportItems")) module = pkg;
  const end = str.to - 1;
  return {
    pkg,
    version: m[2] ?? "",
    at: { from: end - (m[2]?.length ?? 0), to: end },
    module,
    names: star ? "*" : names,
  };
}

/** Every figure in a file that one of the packages draws. */
export function findFigures(tree: Tree, read: (n: Span) => string): Found[] {
  const imports: PackageImport[] = [];
  const found: Found[] = [];
  tree.iterate({
    enter: ({ name, node }) => {
      if (name === "ModuleImport") {
        const i = readImport(read, node);
        if (i) imports.push(i);
        return false;
      }
      if (name !== "FuncCall" || !node.firstChild) return;
      const callee = read(node.firstChild);
      if (callee.length > 60 || callee.includes("(")) return;
      const source = imports.findLast((i) => {
        const { draws } = PACKAGES[i.pkg];
        if (i.module && callee === `${i.module}.${draws}`) return true;
        return i.names === "*" ? callee === draws : i.names[callee] === draws;
      });
      if (!source) return;
      found.push({ from: node.from, to: node.to, source });
      return false;
    },
  });
  return found;
}
export const figuresIn = (text: string) =>
  mentionsPackage(text) ? findFigures(parse(text), (n) => text.slice(n.from, n.to)) : [];

export const isOlder = (a: string, b: string) => {
  const [x = [], y = []] = [a, b].map((v) => v.split(".").map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return (x[i] ?? 0) < (y[i] ?? 0);
  return false;
};

/** One thing in a figure: a shape, an arrow, or a piece of code such as a loop. */
export interface Item extends Span {
  i: number;
  /** The function's name in its package. Empty for other code. */
  fn: string;
  call: Call | null;
  code: string;
}

/** A figure's code, with all offsets counted in `text`. */
export interface Figure {
  /** "#" and the call. */
  text: string;
  source: PackageImport;
  call: Call;
  form: "args" | "block";
  body: Span;
  items: Item[];
  /** Statements between the items, such as imports. */
  setup: (Span & { code: string })[];
}

const DRAWS = new Set(["FuncCall", "ForLoop", "WhileLoop", "Conditional", "CodeBlock"]);

export function readFigure(code: string, source: PackageImport): Figure | null {
  const text = `#${code}`;
  const top = children(parse(text).topNode);
  const node = top[1];
  if (!node || node.to !== text.length) return null;
  const call = readCall(text, node);
  const args = parts(node)[1];
  if (!call?.inside || !args) return null;
  let broken = false;
  node.cursor().iterate((n) => {
    if (n.type.isError) broken = true;
  });
  if (broken) return null;

  const free = parts(args).filter((c) => c.name !== "Named");
  const block = free.length === 1 && free[0]?.name === "CodeBlock" ? free[0] : null;
  if (!block && (source.pkg === "cetz" || source.pkg === "zap")) return null;
  const inner = block ? children(block).find((c) => c.name === "Code") : args;
  const list = block ? (inner ? parts(inner) : []) : free;
  const items: Item[] = [];
  const setup: Figure["setup"] = [];
  for (const n of list) {
    const part = { from: n.from, to: n.to, code: text.slice(n.from, n.to) };
    if (block ? !DRAWS.has(n.name) : n.name === "Spread") {
      setup.push(part);
      continue;
    }
    const c = readCall(text, n);
    const local = c ? lastName(c.callee) : "";
    const names = source.names === "*" ? {} : source.names;
    items.push({ ...part, i: items.length, call: c, fn: names[local] ?? local });
  }
  return {
    text,
    source,
    call,
    form: block ? "block" : "args",
    body: block ? { from: block.from + 1, to: block.to - 1 } : call.inside,
    items,
    setup,
  };
}

/** Adds something after everything else, laid out like its neighbors. */
export function append(f: Figure, codes: string[]): Edit[] {
  if (!codes.length) return [];
  const { text, body } = f;
  const all = f.form === "args" ? f.call.args : [...f.items, ...f.setup];
  const last = all.reduce<Span | null>((a, b) => (!a || b.to > a.to ? b : a), null);
  const lines = text.slice(body.from, body.to).includes("\n");
  const lineOf = (at: number) => text.slice(text.lastIndexOf("\n", at - 1) + 1, at);
  const outer = /^\s*/.exec(lineOf(text.length))?.[0] ?? "";
  // The first one may stand behind the opening parenthesis.
  const first = all.find((a) => !lineOf(a.from).trim()) ?? all[0];
  const indent = lines && first ? (/^\s*/.exec(lineOf(first.from))?.[0] ?? "") : `${outer}  `;
  const end = f.form === "args" ? "," : "";
  const [only, ...more] = codes;
  if (last && end && !lines && only && !more.length && text.length + only.length < 90)
    return [addArg(f.call, only)];
  const added = codes.map((c) => `\n${indent}${c}${end}`).join("");
  if (!last) return [{ from: body.from, to: body.to, insert: `${added}\n${outer}` }];
  // Behind the comma and a comment that belongs to the last one.
  const rest = text.slice(last.to, body.to);
  const comma = end && !/^\s*,/.test(rest) ? "," : "";
  const tail = /^\s*,?[ \t]*(?:\/\/[^\n]*)?/.exec(rest)?.[0].trimEnd() ?? "";
  return [
    {
      from: last.to,
      to: lines ? last.to + tail.length : body.to,
      insert: `${comma}${tail}${added}${lines ? "" : `\n${outer}`}`,
    },
  ];
}

export function remove(f: Figure, items: number[]): Edit[] {
  const spans = f.items.filter((x) => items.includes(x.i));
  if (f.form === "args") {
    const gone = f.call.args.filter((a) => spans.some((s) => s.from === a.from));
    return dropArgs(f.text, f.call, gone);
  }
  return spans.map((s) => {
    const start = f.text.lastIndexOf("\n", s.from - 1) + 1;
    const end = f.text.indexOf("\n", s.to);
    const alone =
      start > f.body.from &&
      end >= 0 &&
      !f.text.slice(start, s.from).trim() &&
      /^\s*;?\s*(?:\/\/.*)?$/.test(f.text.slice(s.to, end));
    if (alone) return { from: start, to: end + 1, insert: "" };
    const tail = /^[ \t]*;?[ \t]*/.exec(f.text.slice(s.to))?.[0].length ?? 0;
    return { from: s.from, to: s.to + tail, insert: "" };
  });
}

/** Moves an item in front of all others, or behind them, by letting the items swap places. */
export function reorder(f: Figure, i: number, to: "front" | "back"): Edit[] {
  const order = f.items.map((x) => x.i).filter((x) => x !== i);
  if (to === "front") order.push(i);
  else order.unshift(i);
  return f.items.flatMap((slot, n) => {
    const next = f.items[order[n] ?? 0];
    return next && next.i !== slot.i ? [{ from: slot.from, to: slot.to, insert: next.code }] : [];
  });
}

/** Where items are after someone else changed the figure. Those that cannot be told are left out. */
export function follow(before: Figure, now: Figure, items: number[]): number[] {
  const [a, b] = [before, now].map((f) => f.items.map((x) => x.code)) as [string[], string[]];
  const once = (list: string[], code: string) => list.indexOf(code) === list.lastIndexOf(code);
  return items.flatMap((i) => {
    const code = a[i] ?? "";
    if (b.includes(code) && once(a, code) && once(b, code)) return [b.indexOf(code)];
    if (a.length !== b.length) return [];
    // The same code, or the same place with code that no item had before.
    return b[i] === code || (!b.includes(code) && !a.includes(b[i] ?? "")) ? [i] : [];
  });
}

/** Sets a statement such as `set-style(…)` before all items. */
export function prepend(f: Figure, code: string): Edit[] {
  const first = f.items[0];
  if (!first) return append(f, [code]);
  const line = f.text.slice(f.text.lastIndexOf("\n", first.from - 1) + 1, first.from);
  const lead = line.trim() ? "" : line;
  return [
    {
      from: first.from,
      to: first.from,
      insert: `${code}${f.form === "args" ? "," : ""}\n${lead}`,
    },
  ];
}
