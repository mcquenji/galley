import type { EditorView } from "@codemirror/view";
import {
  callOf,
  DIAGRAM_SOURCES,
  type DiagramSource,
  importOf,
  importPlace,
} from "../../shared/diagrams";
import { NEW_FIGURES, type NewFigure } from "../figure/new";
import { Sheet } from "../ui/controls";

/** Null stands for draw.io. */
export type NewKind = DiagramSource | NewFigure | null;

/** Asks how a new diagram is going to be made. */
export function NewDiagram({
  onPick,
  onClose,
}: {
  onPick: (kind: NewKind) => void;
  onClose: () => void;
}) {
  const option = (kind: NewKind, name: string, about: string) => (
    <li key={name}>
      <button
        type="button"
        onClick={() => onPick(kind)}
        className="flex w-full flex-col rounded-control px-3 py-2.5 text-left hover:bg-hover"
      >
        <span className="font-semibold">{name}</span>
        <span className="text-sm text-muted">{about}</span>
      </button>
    </li>
  );
  return (
    <Sheet title="New diagram" isOpen onClose={onClose}>
      <div className="-mx-3 flex flex-col gap-4">
        <section>
          <h3 className="px-3 pb-1 text-sm text-muted">Draw it</h3>
          <ul>
            {NEW_FIGURES.map((f) => option(f, f.name, f.about))}
            {option(null, "draw.io", "Any shapes and lines, saved as a picture")}
          </ul>
        </section>
        <section>
          <h3 className="px-3 pb-1 text-sm text-muted">Write it</h3>
          <ul>{DIAGRAM_SOURCES.map((d) => option(d, d.name, d.about))}</ul>
        </section>
      </div>
    </Sheet>
  );
}

/** Puts a new diagram at the cursor, on a line of its own, and its import at the top. */
export function insertDiagram(view: EditorView, picked: NewKind, path: string) {
  const figure = picked !== null && "pkg" in picked;
  const kind = figure ? null : picked;
  const { state } = view;
  if (state.readOnly) return;
  const { from, to } = state.selection.main;
  const top = kind && importPlace(kind, state.doc.toString());
  const add = kind && top !== null ? `${importOf(kind)}\n` : "";
  const before = state.sliceDoc(state.doc.lineAt(from).from, from).trim() ? "\n" : "";
  const after = state.sliceDoc(to, state.doc.lineAt(to).to).trim() ? "\n" : "";
  const code = `${before}#${kind ? callOf(kind, path) : `${figure ? `include "${path}"` : `image("${path}")`}`}`;
  view.dispatch({
    changes: [
      { from: top ?? 0, insert: add },
      { from, to, insert: code + after },
    ],
    selection: { anchor: from + code.length + ((top ?? 0) <= from ? add.length : 0) },
    userEvent: "input",
    scrollIntoView: true,
  });
}
