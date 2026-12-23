import { drawCanvas, drawName, placesOf } from "./draw";
import { drawIcon } from "./icons";
import type { CanvasKind, Tool } from "./kind";

const tool = (
  group: string,
  id: string,
  name: string,
  places: Tool["places"],
  ...hint: string[]
): Tool => ({ id, name, group, icon: drawIcon(id), places, hint });
const DRAG = ["Drag from one end to the other", "Now the other end"];
const POINTS = ["Tap the first point", "Tap the next point", "Tap more points, then finish"];

export const drawKind: CanvasKind = {
  tools: [
    tool("Lines", "line", "Line", 2, ...DRAG),
    tool("Lines", "arrow", "Arrow", 2, ...DRAG),
    tool("Lines", "lines", "Corners", "many", ...POINTS),
    tool("Lines", "curve", "Curve", "many", ...POINTS),
    tool("Lines", "bezier", "Bézier curve", 2, ...DRAG),
    tool("Lines", "arc", "Arc", 3, "Tap where it starts", "Tap a point on it", "Tap where it ends"),
    tool("Lines", "pen", "Pen", "trail", "Draw by hand"),
    tool("Shapes", "rect", "Rectangle", 2, "Drag from corner to corner", "Now the other corner"),
    tool(
      "Shapes",
      "circle",
      "Circle",
      2,
      "Drag from the center outward",
      "Now a point on the circle",
    ),
    tool("Shapes", "ellipse", "Ellipse", 2, "Drag from corner to corner", "Now the other corner"),
    tool("Shapes", "polygon", "Polygon", "many", ...POINTS),
    tool("Shapes", "dot", "Point", 1, "Choose a place for it"),
    tool("Text", "text", "Text", 1, "Choose a place for it"),
    tool("Text", "formula", "Formula", 1, "Choose a place for it"),
    tool(
      "Geometry",
      "axes",
      "Axes",
      2,
      "Drag from the origin to the far corner",
      "Now the far corner",
    ),
    tool("Geometry", "grid", "Grid", 2, "Drag from corner to corner", "Now the other corner"),
    tool(
      "Geometry",
      "angle",
      "Angle",
      3,
      "Tap the corner of the angle",
      "Tap a point on one side",
      "Tap a point on the other side",
    ),
  ],
  usual: () => "text",
  coords: (figure, i) => {
    const item = figure.items[i];
    return item ? placesOf(item).map((p) => p.arg.value.code) : [];
  },
  terminals: () => ({}),
  canvas: drawCanvas,
  nameOf: (figure, i) => {
    const item = figure.items[i];
    return item ? drawName(item) : "";
  },
};
