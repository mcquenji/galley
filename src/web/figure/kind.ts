import type { ReactNode } from "react";
import type { Edit } from "./code";
import type { Figure } from "./figure";
import type { Geometry, Path, XY } from "./probe";

/** What a gesture does to the code, and what should be selected then. */
export interface Change {
  edits: Edit[];
  select?: number[];
}

export interface Tool {
  id: string;
  name: string;
  group: string;
  icon: ReactNode;
  /** How many places it takes. "many": as many as wanted, two at least. "trail": a pen. */
  places: 1 | 2 | 3 | "many" | "trail";
  /** Said while the tool waits for a place, one text per step. */
  hint: string[];
}

export interface Handle {
  id: string;
  at: XY;
  /** "fixed" shows where something is that hangs on something else. */
  look: "point" | "fixed" | "plus" | "bend";
  label: string;
}

/** What is shown while a gesture is under way. */
export interface Sketch {
  paths?: Path[];
  /** Moves the picture of the selected items along. */
  shift?: XY;
  /** The item that would be connected. */
  over?: number | null;
}
export interface Gesture extends Sketch {
  /** Null if letting go here does nothing. */
  change: Change | null;
}

/** An element under the pointer, or null. */
export type At = (p: XY) => number | null;

/** What can be done to a figure on the canvas. Places are in the figure's units, y going up. */
export interface Canvas {
  figure: Figure;
  geometry: Geometry;
  /** Lines to aim at, drawn faintly behind the picture. */
  guides: { x: number[]; y: number[] } | { step: number };
  /** Whether pointing at the item selects it. */
  selectable: (i: number) => boolean;
  /** Whether arrows and wires can end at the item. */
  connects?: (i: number) => boolean;
  /** The lines that stand out when the item is selected, if not all of them do. */
  outline?: (i: number) => Path[];
  snap: (p: XY, free: boolean) => XY;
  /** Rows and columns, for figures whose places move when something is added. */
  cell?: (p: XY) => XY;
  world?: (cell: XY) => XY;
  handles: (i: number) => Handle[];
  /** Extra lines for the selected item, such as those of a curve's control points. */
  aids: (i: number) => Path[];
  move: (items: number[], from: XY, to: XY, free: boolean) => Gesture;
  nudge: (items: number[], dx: number, dy: number, fine: boolean) => Change | null;
  drag: (i: number, handle: string, to: XY, free: boolean, over: number | null) => Gesture;
  /** A click on a handle, without dragging. */
  press: (i: number, handle: string) => Change | null;
  place: (tool: string, places: XY[], free: boolean, over: (number | null)[]) => Gesture;
  remove: (items: number[]) => Change;
  duplicate: (items: number[]) => Change | null;
}

export interface CanvasKind {
  tools: Tool[];
  /** The tool a double click on an empty place uses. */
  usual: (canvas: Canvas) => string | null;
  coords: (figure: Figure, i: number) => string[];
  terminals: (figure: Figure) => Record<string, string[]>;
  canvas: (figure: Figure, geometry: Geometry) => Canvas;
  /** Name of an item for people, such as "Arrow". */
  nameOf: (figure: Figure, i: number) => string;
}

export const line = (...p: XY[]): Path => [p[0] ?? [0, 0], false, p.slice(1).map((q) => ["l", q])];
export const add = (a: XY, b: XY): XY => [a[0] + b[0], a[1] + b[1]];
export const sub = (a: XY, b: XY): XY => [a[0] - b[0], a[1] - b[1]];
export const times = (a: XY, k: number): XY => [a[0] * k, a[1] * k];
export const distance = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const same = (a: XY, b: XY) => distance(a, b) < 1e-3;
export const shifted = (paths: Path[], by: XY): Path[] =>
  paths.map(([start, closed, segments]) => [
    add(start, by),
    closed,
    segments.map(([k, ...p]) => [k, ...p.map((q) => add(q, by))]),
  ]);
export const NOTHING: Gesture = { change: null };
export const circle = (c: XY, r: number): Path => {
  const k = r * 0.5523;
  const [x, y] = c;
  return [
    [x + r, y],
    true,
    [
      ["c", [x + r, y + k], [x + k, y + r], [x, y + r]],
      ["c", [x - k, y + r], [x - r, y + k], [x - r, y]],
      ["c", [x - r, y - k], [x - k, y - r], [x, y - r]],
      ["c", [x + k, y - r], [x + r, y - k], [x + r, y]],
    ],
  ];
};
export const box = (a: XY, b: XY): Path => [
  a,
  true,
  [
    ["l", [b[0], a[1]]],
    ["l", b],
    ["l", [a[0], b[1]]],
  ],
];
