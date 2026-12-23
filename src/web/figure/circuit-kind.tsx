import { circuitCanvas, outlineOf, placesOf, sketchPart, terminalsOf, WIRES } from "./circuit";
import { drawName } from "./draw";
import { drawIcon, Icon } from "./icons";
import type { CanvasKind, Tool } from "./kind";
import { PARTS, type Part, partOf } from "./parts";
import { flatten, pathData, type XY } from "./probe";

/** The component as zap draws it, made to fit. */
export function PartIcon({ part }: { part: Part }) {
  const reach = (outlineOf(part.fn)?.reach ?? 0) + 0.3;
  const paths = part.two
    ? sketchPart(part.fn, [-reach, 0], [reach, 0])
    : sketchPart(part.fn, [0, 0]);
  const all = paths.flatMap(flatten);
  const [xs, ys] = [all.map((p) => p[0]), all.map((p) => p[1])];
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const [y0, y1] = [Math.min(...ys), Math.max(...ys)];
  const k = Math.min(26 / Math.max(x1 - x0, 0.1), 18 / Math.max(y1 - y0, 0.1), 18);
  const at = ([x, y]: XY): XY => [14 + (x - (x0 + x1) / 2) * k, 10 - (y - (y0 + y1) / 2) * k];
  return (
    <Icon>
      <path d={pathData(paths, at)} strokeWidth="1.2" />
      {part.text && (
        <text
          x="14"
          y="10.500"
          textAnchor="middle"
          dominantBaseline="middle"
          fontSize="7.500"
          stroke="none"
          fill="currentColor"
        >
          {part.text}
        </text>
      )}
    </Icon>
  );
}

const WIRE: Tool[] = [
  {
    id: "wire",
    name: "Wire",
    group: "Wires",
    icon: drawIcon("wire"),
    places: 2,
    hint: ["Drag from one connection to another", "Now where it ends"],
  },
  {
    id: "corners",
    name: "Corners",
    group: "Wires",
    icon: drawIcon("corners"),
    places: "many",
    hint: ["Tap where it starts", "Tap each corner", "Tap more corners, then finish"],
  },
  {
    id: "node",
    name: "Connection",
    group: "Wires",
    icon: drawIcon("dot"),
    places: 1,
    hint: ["Choose a place for it"],
  },
  {
    id: "open",
    name: "Terminal",
    group: "Wires",
    icon: drawIcon("open"),
    places: 1,
    hint: ["Choose a place for it"],
  },
  {
    id: "text",
    name: "Text",
    group: "Wires",
    icon: drawIcon("text"),
    places: 1,
    hint: ["Choose a place for it"],
  },
];

export const circuitKind: CanvasKind = {
  tools: [
    ...WIRE,
    ...PARTS.map(
      (p): Tool => ({
        id: p.fn,
        name: p.name,
        group: p.group,
        icon: <PartIcon part={p} />,
        places: p.two ? 2 : 1,
        hint: p.two
          ? ["Drag from one end to the other", "Now the other end"]
          : ["Choose a place for it"],
      }),
    ),
  ],
  usual: () => null,
  coords: (figure, i) => {
    const item = figure.items[i];
    return item ? placesOf(item).map((p) => p.arg.value.code) : [];
  },
  terminals: terminalsOf,
  canvas: circuitCanvas,
  nameOf: (figure, i) => {
    const item = figure.items[i];
    if (!item) return "";
    if (WIRES.has(item.fn)) return "Wire";
    if (item.fn === "node") return "Connection";
    return partOf(item.fn)?.name ?? drawName(item);
  },
};
