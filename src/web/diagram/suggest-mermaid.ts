import { blank, names, type Place, type Suggester, type Suggestion, words } from "./suggestion";

const t = (label: string, about: string, insert: string): Suggestion => ({ label, about, insert });

const TEMPLATES: Suggestion[] = [
  t("flowchart", "Boxes and arrows", "flowchart #{LR}\n  #{Start} --> #{End}\n"),
  t(
    "sequenceDiagram",
    "Messages between people or systems, over time",
    "sequenceDiagram\n  participant #{A}\n  participant #{B}\n  #{A}->>#{B}: #{Hello}\n",
  ),
  t(
    "classDiagram",
    "UML classes",
    "classDiagram\n  class #{Animal} {\n    +String name\n    +speak() void\n  }\n  #{Animal} <|-- #{Dog}\n",
  ),
  t(
    "stateDiagram-v2",
    "States and how they change",
    "stateDiagram-v2\n  [*] --> #{Idle}\n  #{Idle} --> #{Busy}: #{start}\n",
  ),
  t(
    "erDiagram",
    "Database tables and relations",
    "erDiagram\n  #{CUSTOMER} ||--o{ #{ORDER} : #{places}\n",
  ),
  t(
    "gantt",
    "Tasks on a calendar",
    "gantt\n  title #{Plan}\n  dateFormat YYYY-MM-DD\n  section #{One}\n  #{Read} :a1, #{2026-01-01}, 5d\n  #{Write} :after a1, 5d\n",
  ),
  t("pie", "Shares of a whole", 'pie title #{Time}\n  "#{Reading}" : 3\n  "#{Writing}" : 5\n'),
  t(
    "mindmap",
    "Ideas around a topic",
    "mindmap\n  root((#{Topic}))\n    #{First}\n    #{Second}\n",
  ),
  t("timeline", "Events in order", "timeline\n  title #{History}\n  #{2025} : #{First}\n"),
  t("gitGraph", "Commits and branches", "gitGraph\n  commit\n  branch #{work}\n  commit\n"),
  t(
    "journey",
    "Steps and how they feel",
    "journey\n  title #{Day}\n  section #{Work}\n    #{Write}: 5: #{Me}\n",
  ),
  t(
    "quadrantChart",
    "Points in four fields",
    "quadrantChart\n  x-axis #{Low} --> #{High}\n  y-axis #{Low} --> #{High}\n  #{Point}: [0.3, 0.6]\n",
  ),
  t(
    "xychart-beta",
    "Bars and lines",
    'xychart-beta\n  title "#{Title}"\n  x-axis [#{a, b, c}]\n  y-axis "#{Value}" 0 --> 10\n  bar [#{3, 6, 4}]\n',
  ),
  t("sankey-beta", "Flows and their size", "sankey-beta\n#{A},#{B},10\n"),
  t("block-beta", "Blocks in columns", "block-beta\n  columns #{2}\n  #{a} #{b}\n"),
  t(
    "architecture-beta",
    "Services and groups",
    "architecture-beta\n  group #{g}(cloud)[#{Cloud}]\n  service #{a}(server)[#{Server}] in #{g}\n",
  ),
  t(
    "requirementDiagram",
    "Requirements and what meets them",
    "requirementDiagram\n  requirement #{r1} {\n    id: 1\n    text: #{What it does}\n  }\n",
  ),
  t("kanban", "Tasks in columns", "kanban\n  #{Todo}\n    [#{Task}]\n"),
];

const DIRECTIONS = words({
  LR: "Left to right",
  TB: "Top to bottom",
  RL: "Right to left",
  BT: "Bottom to top",
});

interface Kind {
  /** What a line can begin with. */
  starts: Suggestion[];
  /** What can stand between two names. */
  links?: Suggestion[];
  /** Characters links are made of, for the ones that are half typed. */
  link?: RegExp;
}
const NOTE = t("note", "Text beside it", 'note for #{Name} "#{Text}"');
const STYLES = [
  t("classDef", "A look to use several times", "classDef #{name} fill:#{#cde},stroke:#{#246}"),
  t("class", "Gives nodes a look", "class #{node} #{name}"),
  t("style", "The look of one node", "style #{node} fill:#{#cde},stroke:#{#246}"),
];
const DIRECTION: Suggestion = {
  label: "direction",
  about: "Which way it runs",
  insert: "direction ",
  more: true,
};

const KINDS: Record<string, Kind> = {
  flowchart: {
    starts: [
      t("subgraph", "A frame around nodes", "subgraph #{Title}\n  #{}\nend"),
      DIRECTION,
      ...STYLES,
      t("linkStyle", "The look of one arrow", "linkStyle #{0} stroke:#{#246},stroke-width:2px"),
      t("end", "Ends a subgraph", "end"),
    ],
    link: /(?:(?<=\s)[ox])?[-=.<~>][-=.<~>ox]*$/,
    links: words({
      "-->": "Arrow",
      "---": "Line",
      "-.->": "Dotted arrow",
      "==>": "Thick arrow",
      "<-->": "Arrow both ways",
      "--o": "Circle at the end",
      "--x": "Cross at the end",
      "~~~": "Invisible, only for the layout",
    }).concat(t("-->|text|", "Arrow with text", "-->|#{text}| ")),
  },
  sequenceDiagram: {
    starts: [
      t("participant", "Someone who takes part", "participant #{Name}"),
      t("participant as", "With a longer name", "participant #{A} as #{Name}"),
      t("actor", "Drawn as a person", "actor #{Name}"),
      t("Note over", "Text across", "Note over #{A}: #{Text}"),
      t("Note right of", "Text beside", "Note right of #{A}: #{Text}"),
      t("Note left of", "Text beside", "Note left of #{A}: #{Text}"),
      t("loop", "Repeated messages", "loop #{Every minute}\n  #{}\nend"),
      t("alt", "Either, or", "alt #{Case}\n  #{}\nelse #{Other case}\n  \nend"),
      t("opt", "Only sometimes", "opt #{If}\n  #{}\nend"),
      t("par", "At the same time", "par #{First}\n  #{}\nand #{Second}\n  \nend"),
      t("critical", "Has to happen", "critical #{What}\n  #{}\nend"),
      t("break", "Stops here", "break #{When}\n  #{}\nend"),
      t("rect", "Colored background", "rect rgb(#{230, 240, 250})\n  #{}\nend"),
      ...words({
        autonumber: "Numbers the messages",
        activate: "Starts a bar",
        deactivate: "Ends a bar",
        else: "The other case",
        and: "Another branch of par",
        end: "Ends a block",
      }),
    ],
    link: /[-<]*[-<>][-<>x)]*$/,
    links: words({
      "->>": "Message",
      "-->>": "Answer, dashed",
      "->": "Line",
      "-->": "Dashed line",
      "-x": "Lost message",
      "-)": "Does not wait for an answer",
      "<<->>": "Both ways",
    }),
  },
  classDiagram: {
    starts: [
      t("class", "A class with members", "class #{Name} {\n  #{+String name}\n}"),
      t("namespace", "A frame around classes", "namespace #{Name} {\n  #{}\n}"),
      NOTE,
      DIRECTION,
      t("<<interface>>", "Marks an interface", "<<interface>> #{Name}"),
      t("<<abstract>>", "Marks an abstract class", "<<abstract>> #{Name}"),
      t("<<enumeration>>", "Marks an enumeration", "<<enumeration>> #{Name}"),
    ],
    link: /(?:(?<=\s)o)?[-.<|*>][-.<|*>o]*$/,
    links: words({
      "<|--": "Is extended by",
      "--|>": "Extends",
      "..|>": "Implements",
      "-->": "Uses",
      "--": "Is connected to",
      "*--": "Is made of",
      "o--": "Has",
      "..>": "Depends on",
    }),
  },
  stateDiagram: {
    starts: [
      { label: "[*]", about: "Start or end" },
      t("state", "A state with states inside", "state #{Name} {\n  #{}\n}"),
      t("state as", "A longer name", 'state "#{Long name}" as #{s1}'),
      t("choice", "A decision", "state #{c1} <<choice>>"),
      t("fork", "Splits up", "state #{f1} <<fork>>"),
      t("join", "Comes together", "state #{j1} <<join>>"),
      t("note right of", "Text beside", "note right of #{Name}: #{Text}"),
      DIRECTION,
    ],
    link: /-[->]*$/,
    links: words({ "-->": "Changes to" }),
  },
  erDiagram: {
    starts: [
      t("table", "A table with columns", "#{NAME} {\n  int id PK\n  string #{name}\n}"),
      DIRECTION,
    ],
    link: /(?:(?<=\s)o)?[|}{.-][|}o{.-]*$/,
    links: words({
      "||--o{": "One to any number",
      "||--|{": "One to at least one",
      "||--||": "One to one",
      "||--o|": "One to one or none",
      "}o--o{": "Any number to any number",
      "}|--|{": "At least one to at least one",
      "}o--||": "Any number to one",
      "||..o{": "One to any number, not identifying",
    }),
  },
  gantt: {
    starts: [
      t("title", "Above the chart", "title #{Plan}"),
      t("section", "A group of tasks", "section #{Name}"),
      t("dateFormat", "How dates are written", "dateFormat #{YYYY-MM-DD}"),
      t("axisFormat", "How dates are shown", "axisFormat #{%d.%m.}"),
      t("excludes", "Days without work", "excludes #{weekends}"),
      t("task", "With a start and a length", "#{Task} :#{2026-01-01}, #{5d}"),
      t("milestone", "A point in time", "#{Name} :milestone, #{2026-01-01}, 0d"),
    ],
  },
  pie: {
    starts: [
      t("title", "Above the chart", "title #{Title}"),
      t("slice", "One share", '"#{Name}" : #{3}'),
    ],
  },
  gitGraph: {
    starts: [
      { label: "commit" },
      t("commit id", "With a name", 'commit id: "#{name}"'),
      t("commit tag", "With a tag", 'commit tag: "#{v1.0}"'),
      t("branch", "Starts one", "branch #{name}"),
      t("checkout", "Goes to one", "checkout #{main}"),
      t("merge", "Brings one in", "merge #{name}"),
      t("cherry-pick", "Takes one commit", 'cherry-pick id: "#{name}"'),
    ],
  },
  journey: {
    starts: [
      t("title", "Above", "title #{Title}"),
      t("section", "A group of steps", "section #{Name}"),
    ],
  },
  timeline: {
    starts: [t("title", "Above", "title #{Title}"), t("section", "A period", "section #{Name}")],
  },
  quadrantChart: {
    starts: [
      t("title", "Above", "title #{Title}"),
      t("x-axis", "From left to right", "x-axis #{Low} --> #{High}"),
      t("y-axis", "From bottom to top", "y-axis #{Low} --> #{High}"),
      t("quadrant-1", "Top right", "quadrant-1 #{Name}"),
      t("quadrant-2", "Top left", "quadrant-2 #{Name}"),
      t("quadrant-3", "Bottom left", "quadrant-3 #{Name}"),
      t("quadrant-4", "Bottom right", "quadrant-4 #{Name}"),
    ],
  },
  "xychart-beta": {
    starts: [
      t("title", "Above", 'title "#{Title}"'),
      t("x-axis", "Names below", "x-axis [#{a, b, c}]"),
      t("y-axis", "Range on the left", 'y-axis "#{Value}" #{0} --> #{10}'),
      t("bar", "Bars", "bar [#{3, 6, 4}]"),
      t("line", "A line", "line [#{3, 6, 4}]"),
    ],
  },
  "block-beta": { starts: [t("columns", "Blocks beside each other", "columns #{3}"), ...STYLES] },
  "architecture-beta": {
    starts: [
      t("group", "A frame", "group #{name}(#{cloud})[#{Title}]"),
      t("service", "One part", "service #{name}(#{server})[#{Title}]"),
      t("junction", "Where lines meet", "junction #{name}"),
    ],
  },
};
const ALIASES: Record<string, string> = { graph: "flowchart", "stateDiagram-v2": "stateDiagram" };

const SHAPES: [string, string, string][] = [
  ["[", "[Text]", "Box"],
  ["(", "(Text)", "Rounded box"],
  ["{", "{Text}", "Decision"],
  ["(", "([Text])", "Start or end"],
  ["(", "((Text))", "Circle"],
  ["[", "[(Text)]", "Database"],
  ["[", "[[Text]]", "Subroutine"],
  ["[", "[/Text/]", "Input or output"],
  ["{", "{{Text}}", "Hexagon"],
];

/** The kind of diagram, which the first line with content names. */
function headerOf(text: string) {
  const body = blank(text, /^\s*---\n[\s\S]*?\n---(?=\n|$)/, /%%[^\n]*/g);
  const m = /\S[^\n]*/.exec(body);
  return m
    ? { at: m.index, end: m.index + m[0].length, name: /^[\w-]+/.exec(m[0])?.[0] ?? "" }
    : null;
}

const ids = ({ text, pos }: Place, header: number) => {
  const rest = blank(
    text,
    /%%[^\n]*/g,
    /"[^"\n]*"/g,
    /\|[^|\n]*\|/g,
    /:[^\n]*/g,
    /\{[^{}]*\}|\([^()\n]*\)|\[[^[\]\n]*\]/g,
    /^\s*(?:title|classDef|linkStyle|section|direction|note)\b[^\n]*/gim,
  );
  return names(rest.slice(0, header).replace(/\S/g, " ") + rest.slice(header), pos, TAKEN);
};
const TAKEN = new Set(
  "subgraph end class style click direction participant actor as activate deactivate Note note over of right left loop alt else opt par and critical break rect autonumber namespace state x o TB TD LR RL BT rgb fork join choice".split(
    " ",
  ),
);

export const mermaid: Suggester = (at) => {
  const { text, pos, before, lineStart } = at;
  if (/%%/.test(before)) return null;
  const word = /[\p{L}\p{N}_-]*$/u.exec(before)?.[0] ?? "";
  const lead = before.slice(0, before.length - word.length);
  const from = pos - word.length;
  const header = headerOf(text);
  if (!header || (header.at >= lineStart && pos <= header.at + header.name.length))
    return lead.trim() ? null : { from, items: TEMPLATES, eager: !text.trim() };
  if (pos < header.at) return null;
  const name = ALIASES[header.name] ?? header.name;
  if (/^\s*(?:flowchart|graph|direction)\s+$/.test(lead))
    return { from, items: DIRECTIONS, eager: true };
  if (pos <= header.end) return null;
  const kind = KINDS[name];
  if (!kind) return null;
  // Free text begins here, such as what a message says.
  if (name !== "gantt" && /:/.test(before.replace(/:::/g, ""))) return null;
  if ((before.match(/"/g)?.length ?? 0) % 2) return null;
  if (name === "flowchart") {
    const open = /(?:^|[\s&>|-])[\p{L}\p{N}_]+([[({])$/u.exec(before)?.[1];
    if (open) {
      const close = { "[": "]", "(": ")", "{": "}" }[open];
      return {
        from: pos - 1,
        to: pos + (text[pos] === close ? 1 : 0),
        items: SHAPES.filter(([o]) => o === open).map(([, label, about]) => ({
          label,
          about,
          insert: label.replace("Text", "#{Text}"),
        })),
        eager: true,
      };
    }
    if (/[[({|][^\])}|]*$/.test(before.replace(/\[[^\]]*\]|\([^)]*\)|\{[^}]*\}|\|[^|]*\|/g, "")))
      return null;
  }
  // Behind a name and a space, an arrow comes next. Behind an arrow, a name.
  if (kind.links && kind.link) {
    const typed = kind.link.exec(before)?.[0] ?? "";
    const left = before.slice(0, before.length - typed.length);
    const named = /^\s*(?:\[\*\]|[\p{L}\p{N}_]+\S*)\s*$/u.test(left) && !TAKEN.has(left.trim());
    if (named && (typed || /\s$/.test(left)))
      return {
        from: pos - typed.length,
        items: kind.links.map((l) => ({
          ...l,
          insert: l.insert ?? `${l.label} `,
          ...(l.insert ? {} : { more: true }),
        })),
        eager: Boolean(typed),
      };
  }
  if (!lead.trim())
    return { from, items: [...kind.starts, ...(kind.links ? ids(at, header.end) : [])] };

  if (!kind.links) return null;
  if (
    /[-=.>|{}~<*o)x]\s*$/.test(lead) ||
    /\b(?:over|of|as|activate|deactivate|class|style)\s+$/.test(lead)
  ) {
    const items = ids(at, header.end);
    if (name === "stateDiagram") items.unshift({ label: "[*]", about: "End" });
    return { from, items, eager: /[>)|]\s+$/.test(lead) };
  }
  return null;
};
