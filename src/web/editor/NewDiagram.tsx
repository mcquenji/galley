import { DIAGRAM_SOURCES, type DiagramSource } from "../../shared/diagrams";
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
