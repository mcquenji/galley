import { type ReactNode, useEffect, useMemo, useState } from "react";
import { type DiagramSource, importOf } from "../../shared/diagrams";
import { dirName, type FileEntry } from "../../shared/doc";
import type { Diagnostic } from "../../shared/protocol";
import { quote } from "../figure/code";
import { Stage } from "../figure/Stage";
import { useRendering } from "../figure/use-rendering";
import type { Session, SessionState } from "../lib/session";
import { Notice, Register } from "../ui/controls";
import { markOf, readProblem } from "./problem";

/** A diagram's source as it is now, read again when nobody typed for a moment. */
function useText(session: Session, fileId: string) {
  const source = session.text(fileId);
  const [text, setText] = useState(() => source?.toString() ?? "");
  useEffect(() => {
    if (!source) return;
    let timer = 0;
    const read = () => setText(source.toString());
    const changed = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(read, 120);
    };
    read();
    source.observe(changed);
    return () => {
      window.clearTimeout(timer);
      source.unobserve(changed);
    };
  }, [source]);
  return text;
}

/** The diagram alone, drawn while its source is being written. */
export function DiagramPreview({
  session,
  status,
  file,
  kind,
  header,
  onProblem,
}: {
  session: Session;
  status: SessionState["status"];
  file: FileEntry;
  kind: DiagramSource;
  header?: ReactNode;
  /** What to mark in the source. */
  onProblem: (d: Diagnostic | null) => void;
}) {
  const text = useText(session, file.id);
  const empty = !text.trim();
  const drawn = useRendering(
    session,
    status,
    empty
      ? null
      : {
          key: `${kind.id} ${text}`,
          of: text,
          folder: dirName(file.path),
          sources: [
            () =>
              `${importOf(kind)}\n#set page(width: auto, height: auto, margin: 6pt, fill: none)\n#${kind.draw(quote(text))}\n`,
          ],
        },
  );

  // Half a word is not a mistake yet. Once something is wrong, it is kept up to date.
  const [shown, setShown] = useState<{ error: string; text: string } | null>(null);
  const error = empty ? null : drawn.error;
  // biome-ignore lint/correctness/useExhaustiveDependencies: it only matters whether something is shown
  useEffect(() => {
    if (!error) return setShown(null);
    if (drawn.busy) return;
    if (shown) return setShown({ error, text });
    const timer = window.setTimeout(() => setShown({ error, text }), 700);
    return () => window.clearTimeout(timer);
  }, [error, text, drawn.busy]);
  const problem = useMemo(() => shown && readProblem(kind.id, shown.error), [kind.id, shown]);
  const place = problem && shown && markOf(problem, shown.text);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the callback is new each time
  useEffect(() => {
    onProblem(
      problem && place
        ? {
            fileId: file.id,
            path: file.path,
            ...place,
            severity: "error",
            message: problem.message,
          }
        : null,
    );
  }, [problem, file.id, file.path]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the file is left
  useEffect(() => () => onProblem(null), []);

  return (
    <section aria-label="Diagram" className="flex h-full min-w-0 flex-col bg-white">
      {header && (
        <div className="flex h-11 shrink-0 items-center border-b border-line bg-surface px-2 pointer-coarse:h-12">
          {header}
        </div>
      )}
      <div className="relative min-h-0 flex-1">
        {!empty && (
          <Stage
            drawing={drawn.drawing}
            canvas={null}
            selected={[]}
            onSelect={() => {}}
            tool={null}
            onToolDone={() => {}}
            onChange={() => {}}
            onOpen={() => {}}
            usual={null}
            nameOf={() => ""}
            busy={drawn.busy}
            follow
          />
        )}
        {empty ? (
          <p className="grid h-full place-items-center bg-table p-6 text-center text-muted">
            {matchMedia("(pointer: fine)").matches
              ? "This file is empty. Type a letter, or press Ctrl+Space, to see what you can write."
              : "This file is empty. Type a letter to see what you can write."}
          </p>
        ) : (
          !drawn.drawing &&
          !shown && (
            <div className="absolute inset-0 grid place-items-center bg-white">
              <Register state="working" className="size-10" />
            </div>
          )
        )}
        {problem && (
          <div className="absolute bottom-3 left-3 max-w-[min(26rem,calc(100%-10rem))]">
            <Notice>
              {place && <strong>Line {place.from.line + 1}: </strong>}
              {problem.message}
            </Notice>
          </div>
        )}
      </div>
    </section>
  );
}
