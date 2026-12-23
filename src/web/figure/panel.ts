import type { Edit } from "./code";
import type { Figure } from "./figure";
import type { Geometry } from "./probe";

/** What the panel beside the canvas gets to work with. */
export interface PanelProps {
  figure: Figure;
  geometry: Geometry | null;
  /** The selected item, or null for the figure as a whole. */
  item: number | null;
  /** `typing`: one step for undo together with the keystrokes around it. */
  edit: (edits: Edit[], typing?: boolean) => void;
  /** Changes when the main text field should take the focus. */
  focusKey: number;
}
