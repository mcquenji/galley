import type { Figure } from "./figure";
import { flowCanvas, kindOf, labelOf, readClass, readFlow } from "./flow";
import { arrowIcon, shapeIcon } from "./icons";
import type { CanvasKind, Tool } from "./kind";

const box = (group: string, id: string, name: string, icon: string): Tool => ({
  id,
  name,
  group,
  icon: shapeIcon(icon),
  places: 1,
  hint: ["Choose a place for it"],
});
const arrow = (group: string, id: string, name: string): Tool => ({
  id,
  name,
  group,
  icon: arrowIcon(id),
  places: 2,
  hint: ["Drag from one box to another", "Now the box it points to"],
});

export const flowKind: CanvasKind = {
  tools: [
    box("Flowchart", "step", "Step", "rounded"),
    box("Flowchart", "terminal", "Start or end", "pill"),
    box("Flowchart", "decision", "Decision", "diamond"),
    box("Flowchart", "io", "Input, output", "parallelogram"),
    box("Flowchart", "data", "Data", "cylinder"),
    arrow("Flowchart", "arrow", "Arrow"),
    arrow("Flowchart", "line", "Line"),
    box("States", "state", "State", "circle"),
    box("States", "accepting", "Accepting state", "double"),
    box("Classes", "class", "Class", "class"),
    box("Classes", "interface", "Interface", "interface"),
    arrow("Classes", "inherits", "Inherits"),
    arrow("Classes", "implements", "Implements"),
    arrow("Classes", "uses", "Uses"),
    arrow("Classes", "aggregates", "Aggregates"),
    arrow("Classes", "composes", "Composes"),
    box("Math", "formula", "Formula", "formula"),
    arrow("Math", "maps", "Maps to"),
    arrow("Math", "injects", "Injective"),
    arrow("Math", "surjects", "Surjective"),
    arrow("Math", "equals", "Equals"),
    box("Other", "text", "Text", "text"),
  ],
  usual: ({ figure }) => {
    const last = readFlow(figure).nodes.at(-1);
    const kind = last ? kindOf(last) : "step";
    return { terminal: "step", decision: "step", accepting: "state" }[kind] ?? kind;
  },
  coords: () => [],
  terminals: () => ({}),
  canvas: flowCanvas,
  nameOf: (figure: Figure, i) => {
    const flow = readFlow(figure);
    const node = flow.nodes.find((n) => n.item.i === i);
    if (node) {
      const name = readClass(node.body)?.name ?? labelOf(node.body);
      return name ? `Box ${name}` : "Box";
    }
    const edge = flow.edges.find((e) => e.item.i === i);
    if (edge) return labelOf(edge.label) ? `Arrow ${labelOf(edge.label)}` : "Arrow";
    return "Code";
  },
};
