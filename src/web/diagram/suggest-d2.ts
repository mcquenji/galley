import { blank, names, type Suggester, type Suggestion, words } from "./suggestion";

const SHAPES = words({
  rectangle: "The usual one",
  square: "Square",
  circle: "Circle",
  oval: "Oval",
  diamond: "Decision",
  hexagon: "Hexagon",
  parallelogram: "Input or output",
  cylinder: "Database",
  queue: "Queue",
  stored_data: "Stored data",
  document: "Sheet of paper",
  page: "Page",
  package: "Package",
  step: "Step in a row",
  callout: "Speech bubble",
  person: "Person",
  cloud: "Cloud",
  text: "Only text",
  code: "Source code",
  class: "UML class",
  sql_table: "Database table",
  sequence_diagram: "Messages over time",
});
const YES = words({ true: "", false: "" });
const COLORS =
  "red orange gold green teal steelblue blue navy purple pink gray black white transparent"
    .split(" ")
    .map((label): Suggestion => ({ label }));
const VALUES: Record<string, Suggestion[]> = {
  shape: SHAPES,
  direction: words({
    right: "Left to right",
    down: "Top to bottom",
    left: "Right to left",
    up: "Bottom to top",
  }),
  near: words({
    "top-center": "Title",
    "top-left": "",
    "top-right": "",
    "center-left": "",
    "center-right": "",
    "bottom-left": "",
    "bottom-center": "",
    "bottom-right": "",
  }),
  constraint: words({
    primary_key: "Primary key",
    foreign_key: "Foreign key",
    unique: "No value twice",
  }),
  "fill-pattern": words({ dots: "", lines: "", grain: "", none: "" }),
  fill: COLORS,
  stroke: COLORS,
  "font-color": COLORS,
  ...Object.fromEntries(
    ["shadow", "3d", "multiple", "double-border", "bold", "italic", "underline", "animated"].map(
      (k) => [k, YES],
    ),
  ),
};
const key = (list: Record<string, string>): Suggestion[] =>
  Object.entries(list).map(([label, about]) => ({
    label,
    about,
    insert: `${label}: `,
    ...(VALUES[label] ? { more: true } : {}),
  }));
const STYLES = key({
  fill: "Color inside",
  stroke: "Line color",
  "stroke-width": "0 to 15",
  "stroke-dash": "0 to 10, dashed",
  "border-radius": "0 to 20, round corners",
  opacity: "0 to 1",
  "font-size": "8 to 100",
  "font-color": "Text color",
  "fill-pattern": "Dots, lines …",
  shadow: "Shadow below",
  "3d": "Box with depth",
  multiple: "A stack of them",
  "double-border": "Two outlines",
  bold: "Bold text",
  italic: "Slanted text",
  underline: "Line under the text",
});
const STYLE: Suggestion = {
  label: "style",
  about: "Colors and lines",
  insert: "style.",
  more: true,
};
const INSIDE: Suggestion[] = [
  ...key({
    shape: "Its form",
    label: "Text, if not the name",
    direction: "Which way the inside runs",
    near: "A fixed place, such as for a title",
    width: "In pixels",
    height: "In pixels",
    "grid-columns": "Puts the inside in a grid",
    "grid-rows": "Puts the inside in a grid",
    class: "A look from classes",
    constraint: "For columns of a sql_table",
  }),
  STYLE,
];
const TOP: Suggestion[] = [
  ...key({ direction: "Which way it runs" }),
  {
    label: "classes",
    about: "Looks to use several times",
    insert: "classes: {\n  #{name}: {\n    style.fill: #{steelblue}\n  }\n}",
  },
  { label: "container", about: "A frame around others", insert: "#{name}: #{Title} {\n  #{}\n}" },
  { label: "database", about: "Drawn as a cylinder", insert: "#{name}: {shape: cylinder}" },
  {
    label: "table",
    about: "Database table with columns",
    insert:
      "#{name}: {\n  shape: sql_table\n  id: int {constraint: primary_key}\n  #{column}: #{string}\n}",
  },
  {
    label: "class",
    about: "UML class",
    insert: "#{Name}: {\n  shape: class\n  +#{name}: #{string}\n  +#{run}(): #{void}\n}",
  },
];
const LINKS = words({
  "->": "Arrow",
  "<-": "Arrow back",
  "<->": "Both ways",
  "--": "Line",
}).map((l): Suggestion => ({ ...l, insert: `${l.label} `, more: true }));
const TAKEN = new Set(
  [...INSIDE, ...STYLES, ...TOP].map((s) => s.label).concat("true", "false", "classes", "vars"),
);

export const d2: Suggester = ({ text, pos, before }) => {
  if (/(?:^|\s)#/.test(before) || (before.match(/"/g)?.length ?? 0) % 2) return null;
  const clean = blank(text, /(?:^|\s)#[^\n]*/g, /"[^"\n]*"/g, /\|(\w*)\s[\s\S]*?\|/g);
  // What is open around the cursor.
  const stack: string[] = [];
  for (const m of clean.slice(0, pos).matchAll(/[^\n{};]*\{|\}/g)) {
    if (m[0] === "}") stack.pop();
    else stack.push(m[0].split(/[:{]/)[0]?.trim() ?? "");
  }
  const word = /[\p{L}\p{N}_-]*$/u.exec(before)?.[0] ?? "";
  // The beginning of an arrow is no word.
  const link = /^(?:[^:]*[^\s:<-])?(\s+)([<-]+)$/.exec(before);
  if (link && /[^\s{;]/.test(before.slice(0, -(link[2] ?? "").length)))
    return { from: pos - (link[2]?.length ?? 0), items: LINKS, eager: true };
  const from = pos - word.length;
  const statement =
    before
      .slice(0, before.length - word.length)
      .split(/[{};]/)
      .at(-1) ?? "";
  if (/(?:->|<-|--)\s*$/.test(statement) && !statement.includes(":"))
    return { from, items: ids(clean, pos), eager: true };
  const value = /([\w-]+)\s*:\s*$/.exec(statement)?.[1];
  if (value) return VALUES[value] ? { from, items: VALUES[value], eager: true } : null;
  if (statement.includes(":")) return null;
  if (/(?:^|\.)style\.$/.test(statement.trim())) return { from, items: STYLES, eager: true };
  if (/\.$/.test(statement)) return { from, items: [...INSIDE, ...ids(clean, pos)] };
  if (statement.trim()) return /\s$/.test(statement) && !word ? { from, items: LINKS } : null;
  if (stack.at(-1)?.endsWith("style")) return { from, items: STYLES };
  const inside = stack.length > 0;
  return {
    from,
    items: inside ? [...INSIDE, ...ids(clean, pos)] : [...TOP, ...ids(clean, pos)],
    eager: !text.trim(),
  };
};
const ids = (clean: string, pos: number) =>
  names(blank(clean, /:[^\n{};]*/g, /\bstyle\.[\w-]+/g), pos, TAKEN);
