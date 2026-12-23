import { figuresIn, PACKAGES, type Package } from "./figure";

/** Figures that are drawn or set up by hand and saved as Typst code. */
export interface NewFigure {
  pkg: Package;
  name: string;
  about: string;
  /** Name for the file. */
  stem: string;
  code: string;
}
const at = (pkg: Package) => `@preview/${pkg}:${PACKAGES[pkg].version}`;

export const NEW_FIGURES: NewFigure[] = [
  {
    pkg: "fletcher",
    name: "Boxes and arrows",
    about: "Flowcharts, state machines, class diagrams, formulas",
    stem: "flow",
    code: `#import "${at("fletcher")}": diagram, node, edge

#diagram(
  node-stroke: 0.8pt,
  spacing: (3em, 2.5em),
  node((0, 0), [Start], shape: "pill", name: <n1>),
)
`,
  },
  {
    pkg: "cetz",
    name: "Drawing",
    about: "Lines, curves, shapes and formulas on a grid",
    stem: "drawing",
    code: `#import "${at("cetz")}"

#cetz.canvas({
  import cetz.draw: *
})
`,
  },
  {
    pkg: "zap",
    name: "Circuit",
    about: "Electronic components, logic gates and wires",
    stem: "circuit",
    code: `#import "${at("zap")}"

#zap.circuit({
  import zap: *
})
`,
  },
  {
    pkg: "lilaq",
    name: "Plot",
    about: "Functions, measurements and bar charts, from numbers or a formula",
    stem: "plot",
    code: `#import "${at("lilaq")}" as lq

#lq.diagram(
  width: 10cm,
  height: 6cm,
  xlabel: $x$,
  ylabel: $y$,
  lq.plot(lq.linspace(-5, 5, num: 200), x => calc.sin(x), mark: none),
)
`,
  },
];

/** Whether a package's figures can be edited by hand. */
export const canDraw = (pkg: Package) => NEW_FIGURES.some((f) => f.pkg === pkg);
export const drawnIn = (text: string) => figuresIn(text).filter((f) => canDraw(f.source.pkg));

/** Where the figure is in a file that holds nothing else. */
export function onlyFigure(text: string) {
  const [first, more] = drawnIn(text);
  if (!first || more) return null;
  const rest = `${text.slice(0, first.from)}${text.slice(first.to)}`
    .replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "")
    .replace(/^\s*#(?:import|set|show|let)\b.*$/gm, "");
  return /^[\s#]*$/.test(rest) ? first.from : null;
}
