import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as Y from "yjs";
import type { Session, SessionState } from "../lib/session";
import type { Edit } from "./code";
import { type Figure, figuresIn, type PackageImport, readFigure } from "./figure";
import type { CanvasKind } from "./kind";
import { type Drawing, drawingSource, readDrawing } from "./probe";

export interface Open {
  /** The file's text up to the figure. */
  before: string;
  code: string;
  source: PackageImport;
  /** Null while the code cannot be read. */
  figure: Figure | null;
}

/** A figure in a shared file. Its place is kept while others type above it. */
export function useFigure(session: Session, fileId: string, at: number) {
  const text = session.text(fileId);
  const history = session.undoManager(fileId);
  const [open, setOpen] = useState<Open | null>(null);
  const [steps, setSteps] = useState({ undo: 0, redo: 0 });
  const place = useRef<{ from: Y.RelativePosition; to: Y.RelativePosition } | null>(null);
  /** What was undone before the figure was opened is not this editor's business. */
  const floor = useRef(0);

  useEffect(() => {
    if (!text || !history) return;
    floor.current = history.undoStack.length;
    history.stopCapturing();
    const found = figuresIn(text.toString()).find((f) => f.from === at);
    place.current = found
      ? {
          from: Y.createRelativePositionFromTypeIndex(text, found.from),
          to: Y.createRelativePositionFromTypeIndex(text, found.to, -1),
        }
      : null;
    let last: Open | null = null;
    const read = () => {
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
      last = { before, code, source, figure: readFigure(code, source) };
      setOpen(last);
    };
    const count = () =>
      setSteps({
        undo: Math.max(0, history.undoStack.length - floor.current),
        redo: history.redoStack.length,
      });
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

export interface Drawn {
  drawing: Drawing | null;
  /** The figure this is a drawing of. */
  figure: Figure | null;
  /** Why the current code could not be drawn. */
  error: string | null;
  busy: boolean;
}

/** Has the server draw the figure again whenever its code changes. */
export function useDrawing(
  session: Session,
  status: SessionState["status"],
  folder: string,
  open: Open | null,
  kind: CanvasKind | null,
) {
  const [state, setState] = useState<Drawn>({
    drawing: null,
    figure: null,
    error: null,
    busy: true,
  });
  const live = useRef({ open, kind, folder, running: false, gone: false });
  live.current.open = open;
  live.current.kind = kind;
  const code = open?.figure ? `${open.before}\u0000${open.code}` : null;

  const run = useCallback(async () => {
    const l = live.current;
    if (l.running) return;
    l.running = true;
    try {
      for (let done: Open | null = null; !l.gone; ) {
        const now = l.open;
        const { figure } = now ?? {};
        if (!now || !figure || (done && done.code === now.code && done.before === now.before))
          break;
        done = now;
        setState((s) => ({ ...s, busy: true }));
        const ask = (probe: boolean) =>
          session.request("draw", {
            folder: l.folder,
            source: drawingSource({
              figure,
              before: now.before,
              coords: (i) => l.kind?.coords(figure, i) ?? [],
              terminals: l.kind?.terminals(figure) ?? {},
              probe,
            }),
          });
        let r = await ask(l.kind !== null);
        // Perhaps it is only the notes that this figure does not get along with.
        const plain = "error" in r && l.kind ? await ask(false) : null;
        if (plain && "svg" in plain) r = plain;
        if (l.gone) break;
        if ("error" in r) {
          const error = r.error;
          setState((s) => ({ ...s, busy: false, error: reason(error) }));
          continue;
        }
        const { svg, ...rest } = readDrawing(r.svg);
        const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
        // Ready to be shown at once, so the canvas does not flash.
        const image = new Image();
        image.src = url;
        await image.decode().catch(() => {});
        setState((s) => {
          const old = s.drawing?.url;
          if (old) window.setTimeout(() => URL.revokeObjectURL(old), 1_000);
          return { drawing: { ...rest, url }, figure, error: null, busy: false };
        });
      }
    } catch {
      // Offline. Drawn as soon as the connection is back.
      setState((s) => ({ ...s, busy: false }));
    } finally {
      l.running = false;
    }
  }, [session]);

  useEffect(() => {
    live.current.gone = false;
    return () => {
      live.current.gone = true;
    };
  }, []);
  useEffect(() => {
    if (code !== null && status === "online") void run();
  }, [code, status, run]);
  return state;
}

/** Typst's message without the place, which is in code nobody has seen. */
function reason(message: string) {
  const first = message.split("\n").find((l) => l.includes("error:")) ?? message;
  return first.replace(/^.*?error:\s*/, "").slice(0, 300);
}

/** A canvas for the current code. It can be used while the picture still lags behind a little. */
export function useCanvas(kind: CanvasKind | null, open: Open | null, drawn: Drawn) {
  const { figure } = open ?? {};
  const { geometry } = drawn.drawing ?? {};
  return useMemo(() => {
    if (!kind || !figure || !geometry || !drawn.figure) return null;
    const old = drawn.figure.items;
    // Items are known by their number, so none may have gone or changed places.
    const fits =
      figure.items.length >= old.length && old.every((o, i) => figure.items[i]?.fn === o.fn);
    return fits ? kind.canvas(figure, geometry) : null;
  }, [kind, figure, geometry, drawn.figure]);
}
