import { blank, names, type Suggester, type Suggestion, words } from "./suggestion";

const SHAPES = words({
  box: "Rectangle",
  ellipse: "The usual one",
  circle: "Circle",
  doublecircle: "Accepting state",
  diamond: "Decision",
  plaintext: "No outline",
  point: "A dot",
  record: "Fields, split by |",
  cylinder: "Database",
  note: "Sheet with a folded corner",
  folder: "Folder",
  component: "UML component",
  hexagon: "Hexagon",
  octagon: "Octagon",
  parallelogram: "Input or output",
  trapezium: "Trapezium",
  triangle: "Triangle",
  star: "Star",
  house: "House",
  box3d: "Box with depth",
  egg: "Egg",
});
const COLORS =
  "black gray lightgray white red tomato orange gold yellow green lightgreen teal lightblue steelblue blue navy purple violet pink brown transparent"
    .split(" ")
    .map((label): Suggestion => ({ label }));
const ARROWS = words({
  normal: "Filled triangle",
  vee: "Open arrow",
  empty: "Outlined triangle, UML inheritance",
  dot: "Filled circle",
  odot: "Circle",
  diamond: "Filled diamond, composition",
  odiamond: "Diamond, aggregation",
  tee: "Bar",
  crow: "Many, in ER diagrams",
  none: "Nothing",
});
const VALUES: Record<string, Suggestion[]> = {
  shape: SHAPES,
  color: COLORS,
  fillcolor: COLORS,
  fontcolor: COLORS,
  bgcolor: COLORS,
  arrowhead: ARROWS,
  arrowtail: ARROWS,
  style: words({
    filled: "Uses fillcolor",
    rounded: "Round corners",
    dashed: "Dashed line",
    dotted: "Dotted line",
    bold: "Thick line",
    invis: "Takes space, but is not drawn",
  }).concat({ label: '"filled,rounded"', about: "Both" }),
  dir: words({ forward: "Usual", back: "Turned around", both: "Both ends", none: "No arrow" }),
  rankdir: words({
    LR: "Left to right",
    TB: "Top to bottom",
    RL: "Right to left",
    BT: "Bottom to top",
  }),
  rank: words({ same: "All on one level", min: "First level", max: "Last level" }),
  splines: words({
    ortho: "Right angles",
    curved: "Curved",
    line: "Straight",
    polyline: "Straight, with bends",
  }),
  layout: words({
    dot: "Levels, the usual one",
    neato: "Springs",
    fdp: "Springs, also for clusters",
    circo: "Circles",
    twopi: "Rings around the middle",
  }),
};
const attribute = (list: Record<string, string>): Suggestion[] =>
  Object.entries(list).map(([label, about]) =>
    VALUES[label]
      ? { label, about, insert: `${label}=`, more: true }
      : { label, about, insert: /label$|^tooltip$/.test(label) ? `${label}="#{}"` : `${label}=` },
  );
const NODE = attribute({
  label: "Text inside",
  shape: "Outline",
  style: "Filled, dashed, rounded …",
  color: "Line color",
  fillcolor: "Needs style=filled",
  fontcolor: "Text color",
  fontsize: "In points",
  width: "At least, in inches",
  height: "At least, in inches",
  penwidth: "Thickness of the line",
  xlabel: "Text beside it",
});
const EDGE = attribute({
  label: "Text beside the line",
  style: "Dashed, bold …",
  color: "Line color",
  dir: "Which ends have arrows",
  arrowhead: "Shape at the end",
  arrowtail: "Shape at the start",
  weight: "Higher is shorter and straighter",
  constraint: "false: no influence on the levels",
  headlabel: "Text at the end",
  taillabel: "Text at the start",
  penwidth: "Thickness of the line",
  fontsize: "In points",
});
const GRAPH = attribute({
  rankdir: "Which way it runs",
  label: "Title",
  splines: "How lines run",
  nodesep: "Space between nodes",
  ranksep: "Space between levels",
  bgcolor: "Background",
  fontsize: "In points",
  layout: "How things are arranged",
  rank: "Level of the nodes in here",
});
const STATEMENTS: Suggestion[] = [
  { label: "node", about: "The look of all nodes", insert: "node [#{shape=box}]" },
  { label: "edge", about: "The look of all edges", insert: "edge [#{color=gray}]" },
  {
    label: "subgraph",
    about: "A frame around nodes",
    insert: 'subgraph cluster_#{name} {\n  label="#{Title}"\n  #{}\n}',
  },
  { label: "same level", about: "Puts nodes side by side", insert: "{ rank=same; #{a; b} }" },
  ...GRAPH,
];
const TEMPLATES: Suggestion[] = [
  {
    label: "digraph",
    about: "With arrows",
    insert: "digraph {\n  rankdir=#{LR}\n  #{A} -> #{B}\n}\n",
  },
  { label: "graph", about: "Without arrows", insert: "graph {\n  #{A} -- #{B}\n}\n" },
  {
    label: "automaton",
    about: "States with a start and an end",
    insert:
      'digraph {\n  rankdir=LR\n  node [shape=circle]\n  start [shape=point]\n  #{q1} [shape=doublecircle]\n  start -> #{q0}\n  #{q0} -> #{q1} [label="#{a}"]\n}\n',
  },
];
const TAKEN = new Set(
  ["digraph", "graph", "subgraph", "node", "edge", "strict", "true", "false"].concat(
    [...NODE, ...EDGE, ...GRAPH].map((s) => s.label),
  ),
);

export const graphviz: Suggester = ({ text, pos, before }) => {
  // Offsets stay, so what is left can be searched as if it were the source.
  const clean = blank(text, /\/\/[^\n]*/g, /\/\*[\s\S]*?\*\//g, /"(?:\\.|[^"\\])*"/g);
  const up = clean.slice(0, pos);
  if (text.slice(0, pos).trim() && !up.trim()) return null;
  const last = up.length - before.length;
  if ((blank(text.slice(last, pos), /\\"/g, /"[^"\n]*"/g).match(/"/g)?.length ?? 0) % 2)
    return null;
  const word = /[\p{L}\p{N}_]*$/u.exec(up)?.[0] ?? "";
  const from = pos - word.length;
  const lead = up.slice(0, from);
  if (!/\{/.test(up)) return lead.trim() ? null : { from, items: TEMPLATES, eager: !text.trim() };

  const value = /([a-z]+)\s*=\s*$/.exec(lead)?.[1];
  if (value) return VALUES[value] ? { from, items: VALUES[value], eager: true } : null;
  const bracket = lead.lastIndexOf("[");
  if (bracket > lead.lastIndexOf("]")) {
    if (!/[[,;\s]$/.test(lead)) return null;
    const statement =
      lead
        .slice(0, bracket)
        .split(/[;{}\n]/)
        .at(-1) ?? "";
    const edge = /-[->]|^\s*edge\b/.test(statement);
    const items = edge ? EDGE : /^\s*graph\b/.test(statement) ? GRAPH : NODE;
    return { from, items, eager: /\[$/.test(lead) };
  }
  const ids = () =>
    names(blank(clean, /\[[^\]]*\]?/g, /\bcluster\w*/g, /=\s*\w+/g), pos, TAKEN).slice(0, 100);
  if (/-[->]\s*$/.test(lead)) return { from, items: ids(), eager: true };
  if (/(?:^|[;{}\n])\s*$/.test(lead)) return { from, items: [...STATEMENTS, ...ids()] };
  const link = /^([\s\S]*[\p{L}\p{N}_"])\s+(-?)$/u.exec(up);
  if (link && !word) {
    const arrow = /^\s*(?:strict\s+)?graph\b/.test(clean) ? "--" : "->";
    return {
      from: pos - (link[2]?.length ?? 0),
      items: [
        { label: arrow, about: "Connects to", insert: `${arrow} `, more: true },
        { label: "[ ]", about: "Text and look", insert: '[label="#{}"]' },
      ],
      eager: link[2] === "-",
    };
  }
  return null;
};
