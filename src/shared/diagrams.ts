/**
 * Diagrams that are written as text. The source is a file of its own, and a
 * package from Typst Universe draws it, so a project also compiles elsewhere.
 */
export interface DiagramSource {
  id: "mermaid" | "graphviz" | "d2" | "wavedrom";
  name: string;
  about: string;
  /** The first one is used for new files. */
  endings: string[];
  package: string;
  /** Typst code that draws the file at a path. */
  call: (path: string) => string;
  /** What a new file starts with. */
  example: string;
}

export const DIAGRAM_SOURCES: DiagramSource[] = [
  {
    id: "mermaid",
    name: "Mermaid",
    about: "Flowcharts, sequences, classes, states, ER, Gantt",
    endings: ["mmd", "mermaid"],
    package: "merman:0.7.0",
    call: (p) => `merman.mermaid(read("${p}"))`,
    example: `flowchart LR
  Idea --> Draft
  Draft --> Check{Good?}
  Check -->|Yes| Done
  Check -->|No| Draft
`,
  },
  {
    id: "graphviz",
    name: "Graphviz",
    about: "Graphs, trees and automata, arranged for you",
    endings: ["dot", "gv"],
    package: "diagraph:0.3.8",
    call: (p) => `diagraph.render(read("${p}"))`,
    example: `digraph {
  rankdir=LR
  node [shape=box]
  Idea -> Draft -> Done
  Draft -> Draft [label="again"]
}
`,
  },
  {
    id: "d2",
    name: "D2",
    about: "Architecture, containers and tables",
    endings: ["d2"],
    package: "tiago:0.1.0",
    call: (p) => `tiago.render(read("${p}"))`,
    example: `direction: right
Browser -> Server: request
Server -> Database: query
Database: {shape: cylinder}
`,
  },
  {
    id: "wavedrom",
    name: "WaveDrom",
    about: "Timing of digital signals",
    endings: ["wavedrom"],
    package: "wavy:0.1.3",
    call: (p) => `wavy.render(read("${p}"))`,
    example: `{
  signal: [
    { name: "clk", wave: "p......" },
    { name: "bus", wave: "x.34.5x", data: "head body tail" },
    { name: "ack", wave: "0.1..0." },
  ],
}
`,
  },
];

export const diagramSource = (path: string) =>
  DIAGRAM_SOURCES.find((d) => d.endings.some((e) => path.toLowerCase().endsWith(`.${e}`)));

export const importOf = (d: DiagramSource) => `#import "@preview/${d.package}"`;

/** Where the import has to go in a document, or null if it is there already. */
export function importPlace(d: DiagramSource, source: string): number | null {
  const name = d.package.split(":")[0];
  if (new RegExp(`^#import "@preview/${name}:[^"]+"[ \\t]*$`, "m").test(source)) return null;
  // Below the comments a file may begin with.
  return /^(?:[ \t]*(?:\/\/[^\n]*)?\n)*/.exec(source)?.[0].length ?? 0;
}
