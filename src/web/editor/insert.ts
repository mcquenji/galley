import type { EditorState } from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";
import {
  callOf,
  type DiagramSource,
  diagramSource,
  importOf,
  importPlace,
} from "../../shared/diagrams";
import { baseName, extension, isFontPath, isImagePath } from "../../shared/doc";
import { children, parse, type Span } from "../figure/code";

/** A file of the project that a document is going to use. */
export interface Asset {
  /** As the document has to write it. */
  path: string;
  /** Its source, if it is a text file. */
  text?: string | undefined;
}

/** Fonts are used by their name, so there is nothing to insert for them. */
export const canInsert = (path: string) => !isFontPath(path);

const DATA = ["json", "yaml", "yml", "toml", "xml", "cbor"];
const PROSE = ["txt", "md"];

/** Code without its "#". A statement does not work as an argument. */
interface Usage {
  code: string;
  statement?: true;
  needs?: DiagramSource;
}

/** The Typst code that shows a file, or makes its content available. */
export function usageOf({ path, text }: Asset): Usage {
  const file = `"${path}"`;
  const ending = extension(path);
  const drawn = diagramSource(path);
  if (drawn) return { code: callOf(drawn, path), needs: drawn };
  if (isImagePath(path) || ending === "pdf") return { code: `image(${file})` };
  if (ending === "typ")
    return onlyDefines(text ?? "")
      ? { code: `import ${file}: *`, statement: true }
      : { code: `include ${file}` };
  if (ending === "bib") return { code: `bibliography(${file})` };
  if (ending === "csv" || ending === "tsv") {
    const read = ending === "csv" ? `csv(${file})` : `csv(${file}, delimiter: "\\t")`;
    return { code: `table(columns: ${read}.first().len(), ..${read}.flatten())` };
  }
  if (DATA.includes(ending)) {
    const read = `${ending === "yml" ? "yaml" : ending}(${file})`;
    return { code: `let ${nameFor(path)} = ${read}`, statement: true };
  }
  if (PROSE.includes(ending)) return { code: `read(${file})` };
  if (text !== undefined) return { code: `raw(read(${file}), lang: "${ending}", block: true)` };
  return { code: file };
}

/** A variable name made from a file's name. */
function nameFor(path: string) {
  const name = baseName(path)
    .replace(/\.[^.]*$/, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^[-\p{N}]+|-+$/gu, "")
    .toLowerCase();
  // A bare "let" or "data" from a file called let.json would not compile.
  return !name ||
    /^(let|set|show|if|else|for|while|in|not|and|or|return|import|include|none|auto|true|false|as|break|continue|context)$/.test(
      name,
    )
    ? "data"
    : name;
}

/** Whether a file has functions and values for others, but nothing to show. */
export function onlyDefines(text: string) {
  let defines = false;
  for (const n of children(parse(text).topNode)) {
    if (n.name === "LetBinding") defines = true;
    else if (
      !/^(Hash|Space|Parbreak|LineComment|BlockComment|Semicolon|ModuleImport|SetRule|ShowRule)$/.test(
        n.name,
      )
    )
      return false;
  }
  return defines;
}

/** What to dispatch to the editor. */
export interface Insertion {
  changes: { from: number; to: number; insert: string }[];
  selection: { anchor: number };
  userEvent: "input.drop";
  scrollIntoView: true;
}
const done = (changes: Insertion["changes"], anchor: number): Insertion => ({
  changes,
  selection: { anchor },
  userEvent: "input.drop",
  scrollIntoView: true,
});

type Place =
  /** Between the quotes of a string. */
  ({ in: "string" } & Span) | { in: "text" | "code" | "list" };

const LISTS = new Set(["Args", "Array", "Dict", "Parenthesized"]);
const CODE = new Set(["CodeBlock", "Code"]);
const TEXT = new Set([
  "Markup",
  "ContentBlock",
  "Equation",
  "Typst",
  "LineComment",
  "BlockComment",
]);

function placeAt(state: EditorState, root: SyntaxNode, pos: number): Place {
  for (let n: SyntaxNode | null = root.resolveInner(pos, -1); n; n = n.parent) {
    // Next to a bracket is outside of it.
    if (
      pos <= n.from ||
      (pos >= n.to && n.parent && /[)\]}"$]$/.test(state.sliceDoc(n.from, n.to)))
    )
      continue;
    if (n.name === "Str") return { in: "string", from: n.from + 1, to: n.to - 1 };
    if (LISTS.has(n.name)) return { in: "list" };
    if (CODE.has(n.name)) return { in: "code" };
    if (TEXT.has(n.name)) return { in: "text" };
  }
  return { in: "text" };
}

/**
 * Puts files into a document, written as the place needs it: on a line of
 * their own in the text, without "#" in code, and as a path between quotes.
 */
export function insertion(state: EditorState, at: Span, assets: Asset[]): Insertion | null {
  const usable = assets.filter((a) => canInsert(a.path));
  const [first] = usable;
  if (!first || state.readOnly) return null;
  const source = state.doc.toString();
  const place = placeAt(state, parse(source).topNode, at.from);

  if (place.in === "string") {
    const old = state.sliceDoc(place.from, place.to);
    // Another picture for the same call.
    const swap = /^[^@\s][^\n]*\.\w{1,8}$/.test(old) || !old;
    const { from, to } = swap ? place : at;
    return done([{ from, to, insert: first.path }], from + first.path.length);
  }

  const uses = usable.map((a) =>
    place.in === "list" && usageOf(a).statement ? { code: `"${a.path}"` } : usageOf(a),
  );
  const line = { from: state.doc.lineAt(at.from).from, to: state.doc.lineAt(at.to).to };
  const before = state.sliceDoc(line.from, at.from);
  const after = state.sliceDoc(at.to, line.to);
  let code: string;
  let tail = "";
  if (place.in === "list") {
    const prev = source.slice(0, at.from).trimEnd().slice(-1);
    const next = source.slice(at.to).trimStart().slice(0, 1);
    code = `${/[(,:]/.test(prev) ? "" : ", "}${uses.map((u) => u.code).join(", ")}`;
    if (!/[),]/.test(next)) tail = after.trim() ? ", " : ",";
  } else {
    const indent = /^\s*/.exec(before)?.[0] ?? "";
    const mark = place.in === "text" ? "#" : "";
    code = `${/[^\s[{]\s*$/.test(before) ? `\n${indent}` : ""}${uses.map((u) => mark + u.code).join(`\n${indent}`)}`;
    if (/^\s*[^\s\]}]/.test(after)) tail = `\n${indent}`;
  }

  const imports = [...new Set(uses.map((u) => u.needs))].flatMap((d) => {
    const top = d ? importPlace(d, source) : null;
    if (!d || top === null) return [];
    const from = Math.min(top, at.from);
    return [{ from, to: from, insert: `${importOf(d)}\n` }];
  });
  const shift = imports.reduce((n, i) => n + i.insert.length, 0);
  return done(
    [...imports, { from: at.from, to: at.to, insert: code + tail }],
    at.from + shift + code.length,
  );
}

/** Code that is never part of a paragraph, even without an empty line in between. */
const BLOCK =
  /^(?:(?:image|figure|table|grid|bibliography|outline|pagebreak)\s*\(|include\b|(?:merman|diagraph|tiago|wavy)\.)/;

/**
 * Where something can stand that was dropped on a paragraph, a heading or a
 * picture of the finished page: below it. Null inside of code that only
 * produces the page, such as a template.
 */
export function below(text: string, pos: number): number | null {
  const root = parse(text).topNode;
  let level: SyntaxNode = root;
  for (let n: SyntaxNode | null = root.resolveInner(pos, 1); n; n = n.parent) {
    if (/^(LetBinding|SetRule|ShowRule|ModuleImport)$/.test(n.name)) return null;
    // Content with paragraphs of its own, such as a box around a whole section.
    if (level === root && n.name === "Markup" && children(n).some((c) => c.name === "Parbreak"))
      level = n;
  }
  const parts = children(level);
  const at = parts.findIndex((c) => pos < c.to);
  if (at < 0) return level.to;
  let end = parts[at]?.to ?? level.to;
  const alone = (c: SyntaxNode | null | undefined) =>
    c?.name === "Heading" || (c && BLOCK.test(text.slice(c.from, c.to)));
  if (alone(parts[at])) return end;
  for (const c of parts.slice(at + 1)) {
    if (c.name === "Parbreak" || alone(c.name === "Hash" ? c.nextSibling : c)) break;
    if (c.name !== "Space") end = c.to;
  }
  return end;
}

/** Like `insertion`, but as a paragraph of its own. */
export function insertionBelow(state: EditorState, pos: number, assets: Asset[]) {
  const text = state.doc.toString();
  const at = below(text, pos);
  if (at === null) return null;
  const spec = insertion(state, { from: at, to: at }, assets);
  if (!spec) return null;
  // The line break in front becomes an empty line, and there is one behind.
  const last = spec.changes.at(-1);
  if (!last) return null;
  const add = last.insert.startsWith("\n") ? "\n" : "";
  last.insert = add + last.insert;
  if (/^[ \t]*\n[ \t]*\S/.test(text.slice(at))) last.insert += "\n";
  spec.selection.anchor += add.length;
  return spec;
}
