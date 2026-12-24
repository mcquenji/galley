import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as Y from "yjs";
import type { Session, SessionState } from "../lib/session";
import type { Edit } from "./code";
import { type Figure, figuresIn, type PackageImport, readFigure } from "./figure";
import type { CanvasKind } from "./kind";
import { drawingSource } from "./probe";
import { type Rendered, useRendering } from "./use-rendering";

export interface Open {
  /** The file's text up to the figure. */
  before: string;
  code: string;
  source: PackageImport;
  /** Null while the code cannot be read. */
  figure: Figure | null;
}

/** A figure in a shared file. Its place is kept while others type above it. */
export function useFigure(
  session: Session,
  fileId: string,
  at: number,
  /** Someone else changed the figure. */
  onOthers: (before: Figure, now: Figure) => void,
) {
  const others = useRef(onOthers);
  others.current = onOthers;
  const text = session.text(fileId);
  const history = session.undoManager(fileId);
  const [open, setOpen] = useState<Open | null>(null);
  const [steps, setSteps] = useState({ undo: 0, redo: 0 });
  const place = useRef<{ from: Y.RelativePosition; to: Y.RelativePosition } | null>(null);
  /** What was undone before the figure was opened is not this editor's business. */
  const floor = useRef({ undo: 0, redo: 0 });

  useEffect(() => {
    if (!text || !history) return;
    floor.current = { undo: history.undoStack.length, redo: history.redoStack.length };
    history.stopCapturing();
    const found = figuresIn(text.toString()).find((f) => f.from === at);
    place.current = found
      ? {
          from: Y.createRelativePositionFromTypeIndex(text, found.from),
          to: Y.createRelativePositionFromTypeIndex(text, found.to, -1),
        }
      : null;
    let last: Open | null = null;
    let known: Figure | null = null;
    const read = (_?: unknown, by?: Y.Transaction) => {
      const offset = (p: Y.RelativePosition | undefined) =>
        p && Y.createAbsolutePositionFromRelativePosition(p, session.doc)?.index;
      const from = offset(place.current?.from);
      const to = offset(place.current?.to);
      if (from == null || to == null || to <= from) return setOpen(null);
      const doc = text.toString();
      const before = doc.slice(0, from);
      const code = doc.slice(from, to);
      const source =
        last && last.before === before
          ? last.source
          : figuresIn(doc).find((f) => f.from === from)?.source;
      if (!source) return setOpen(last ? { ...last, before, code, figure: null } : null);
      const figure = readFigure(code, source);
      if (figure) {
        if (by?.origin === session && known) others.current(known, figure);
        known = figure;
      }
      last = { before, code, source, figure };
      setOpen(last);
    };
    const count = () => {
      // A new edit throws away what could be redone from before.
      floor.current.redo = Math.min(floor.current.redo, history.redoStack.length);
      setSteps({
        undo: Math.max(0, history.undoStack.length - floor.current.undo),
        redo: history.redoStack.length - floor.current.redo,
      });
    };
    read();
    count();
    text.observe(read);
    history.on("stack-item-added", count);
    history.on("stack-item-popped", count);
    return () => {
      text.unobserve(read);
      history.off("stack-item-added", count);
      history.off("stack-item-popped", count);
      history.stopCapturing();
    };
  }, [session, text, history, at]);

  /** Applies edits whose offsets count in the figure's own text. */
  const edit = useCallback(
    (edits: Edit[], typing = false) => {
      const from =
        place.current &&
        Y.createAbsolutePositionFromRelativePosition(place.current.from, session.doc)?.index;
      if (!text || from == null || !edits.length) return;
      if (!typing) history?.stopCapturing();
      session.doc.transact(() => {
        for (const e of [...edits].sort((a, b) => b.from - a.from || b.to - a.to)) {
          // One character less: the figure's text starts with an added "#".
          const start = from + e.from - 1;
          if (e.to > e.from) text.delete(start, e.to - e.from);
          if (e.insert) text.insert(start, e.insert);
        }
      });
    },
    [session, text, history],
  );
  /** Changes the file outside of the figure, such as a package's version. */
  const editFile = useCallback(
    (edits: Edit[]) => {
      if (!text) return;
      history?.stopCapturing();
      session.doc.transact(() => {
        for (const e of [...edits].sort((a, b) => b.from - a.from)) {
          text.delete(e.from, e.to - e.from);
          text.insert(e.from, e.insert);
        }
      });
    },
    [session, text, history],
  );
  return {
    open,
    edit,
    editFile,
    steps,
    undo: () => steps.undo > 0 && history?.undo(),
    redo: () => steps.redo > 0 && history?.redo(),
  };
}

export type Drawn = Rendered<Figure>;

/** Has the server draw the figure again whenever its code changes. */
export function useDrawing(
  session: Session,
  status: SessionState["status"],
  folder: string,
  open: Open | null,
  kind: CanvasKind | null,
): Drawn {
  const { figure, before = "", code } = open ?? {};
  const job = useMemo(() => {
    if (!figure) return null;
    const source = (probe: boolean) => () =>
      drawingSource({
        figure,
        before,
        coords: (i) => kind?.coords(figure, i) ?? [],
        terminals: kind?.terminals(figure) ?? {},
        probe,
      });
    return {
      key: `${before}\u0000${code}`,
      of: figure,
      folder,
      // Perhaps it is only the notes that a figure does not get along with.
      sources: kind ? [source(true), source(false)] : [source(false)],
    };
  }, [figure, before, code, folder, kind]);
  return useRendering(session, status, job);
}

/** A canvas for the current code. It can be used while the picture still lags behind a little. */
export function useCanvas(kind: CanvasKind | null, open: Open | null, drawn: Drawn) {
  const { figure } = open ?? {};
  const { geometry } = drawn.drawing ?? {};
  return useMemo(() => {
    if (!kind || !figure || !geometry || !drawn.of) return null;
    const old = drawn.of.items;
    // Items are known by their number, so none may have gone or changed places.
    const fits =
      figure.items.length >= old.length && old.every((o, i) => figure.items[i]?.fn === o.fn);
    return fits ? kind.canvas(figure, geometry) : null;
  }, [kind, figure, geometry, drawn.of]);
}
