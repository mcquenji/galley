import { useBlocker } from "@tanstack/react-router";
import { toHexString } from "lib0/buffer";
import { digest } from "lib0/hash/sha256";
import { useEffect, useRef, useState } from "react";
import { baseName } from "../../shared/doc";
import { request, saveAs } from "../lib/api";
import { useDark } from "../lib/theme";
import { Button, Register, toast } from "../ui/controls";

/** A drawing with nothing on it, in the form draw.io saves. */
export const EMPTY_DIAGRAM =
  '<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="240px" height="120px" viewBox="0 0 240 120" content="&lt;mxfile&gt;&lt;diagram name=&quot;Page-1&quot;&gt;&lt;mxGraphModel grid=&quot;1&quot; page=&quot;0&quot;&gt;&lt;root&gt;&lt;mxCell id=&quot;0&quot;/&gt;&lt;mxCell id=&quot;1&quot; parent=&quot;0&quot;/&gt;&lt;/root&gt;&lt;/mxGraphModel&gt;&lt;/diagram&gt;&lt;/mxfile&gt;"></svg>';

/**
 * draw.io, from this server, in a frame that cannot reach the user's session.
 * It saves an SVG that carries the editable diagram inside.
 */
export function DiagramEditor({
  path,
  source,
  hash,
  save,
  onClose,
}: {
  path: string;
  /** Address of the current SVG. */
  source: string;
  /** Of the current SVG. */
  hash: string;
  /** `replaces`: hashes of what this editor opened or saved. Anything else is someone else's work. */
  save: (svg: Blob, replaces: string[]) => Promise<void>;
  onClose: () => void;
}) {
  const dark = useDark();
  const [theme] = useState(dark);
  const frame = useRef<HTMLIFrameElement>(null);
  const [state, setState] = useState<"opening" | "saved" | "changed" | "saving" | "failed">(
    "opening",
  );
  /** What could not be saved. */
  const [draft, setDraft] = useState<Blob | null>(null);
  const live = useRef({ save, onClose });
  live.current = { save, onClose };
  const done = useRef<() => void>(() => {});
  const unsaved = useRef<() => boolean>(() => false);
  useBlocker({
    shouldBlockFn: () =>
      unsaved.current() &&
      !window.confirm(
        "The last changes to this diagram have not been saved. If you leave now, they are lost.\n\nLeave anyway?",
      ),
    enableBeforeUnload: () => unsaved.current(),
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: opened once; saving changes the address
  useEffect(() => {
    let timer: number | undefined;
    let patience: number | undefined;
    let dirty = false;
    let busy = false;
    let leaving = false;
    let gone = false;
    unsaved.current = () => dirty || busy;
    let base = hash;
    /** Saved perhaps, if only the answer got lost. */
    let tried: string[] = [];
    const post = (m: object) => frame.current?.contentWindow?.postMessage(JSON.stringify(m), "*");
    const load = request("GET", source.replace(/^\/api/, ""))
      .then((r) => r.text())
      .then((svg) => {
        const root = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
        return root.getAttribute("content") ?? "";
      });
    const exportNow = () => {
      window.clearTimeout(timer);
      if (busy || !dirty) return;
      busy = true;
      dirty = false;
      setState("saving");
      post({ action: "export", format: "xmlsvg" });
      patience = window.setTimeout(() => failed("draw.io did not answer."), 20_000);
    };
    const failed = (why: string, draft: Blob | null = null) => {
      busy = false;
      dirty = true;
      leaving = false;
      if (gone) return;
      setState("failed");
      setDraft(draft);
      toast(`The diagram could not be saved. ${why}`, "error");
    };
    const store = async (data: string) => {
      window.clearTimeout(patience);
      let file: Blob | null = null;
      try {
        // "data:image/svg+xml;base64,…"
        const svg = Uint8Array.from(atob(data.slice(data.indexOf(",") + 1)), (c) =>
          c.charCodeAt(0),
        );
        file = new Blob([svg], { type: "image/svg+xml" });
        const next = toHexString(digest(svg));
        const replaces = [base, ...tried];
        tried = [...tried, next].slice(-50);
        await live.current.save(file, replaces);
        base = next;
        tried = [];
        busy = false;
        if (gone) return;
        setState(dirty ? "changed" : "saved");
        if (dirty) exportNow();
        else if (leaving) live.current.onClose();
      } catch (e) {
        failed((e as Error).message, file);
      }
    };
    const listen = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || typeof e.data !== "string") return;
      let m: { event?: string; data?: string };
      try {
        m = JSON.parse(e.data);
      } catch {
        return;
      }
      if (m.event === "configure")
        post({ action: "configure", config: { defaultFonts: ["Helvetica", "Times New Roman"] } });
      else if (m.event === "init")
        load.then(
          (xml) => post({ action: "load", autosave: 1, xml }),
          (err: Error) => {
            toast(err.message, "error");
            live.current.onClose();
          },
        );
      else if (m.event === "load") setState("saved");
      else if (m.event === "autosave" || m.event === "save") {
        dirty = true;
        setState((s) => (s === "saving" ? s : "changed"));
        window.clearTimeout(timer);
        timer = window.setTimeout(exportNow, m.event === "save" ? 0 : 1200);
      } else if (m.event === "export" && m.data) void store(m.data);
    };
    done.current = () => {
      if (!dirty && !busy) return live.current.onClose();
      leaving = true;
      exportNow();
    };
    window.addEventListener("message", listen);
    return () => {
      gone = true;
      window.clearTimeout(timer);
      window.clearTimeout(patience);
      window.removeEventListener("message", listen);
    };
  }, []);

  const params = new URLSearchParams({
    embed: "1",
    proto: "json",
    configure: "1",
    libraries: "1",
    stealth: "1",
    ui: "min",
    dark: theme ? "1" : "0",
    noSaveBtn: "1",
    noExitBtn: "1",
    saveAndExit: "0",
    lang: "en",
  });
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Diagram ${path}`}
      className="fixed inset-0 z-40 flex flex-col bg-surface pb-[env(safe-area-inset-bottom)]"
    >
      <div className="flex h-13 shrink-0 items-center gap-3 border-b border-line px-3">
        <span className="min-w-0 truncate font-semibold">{baseName(path)}</span>
        <span className="text-sm text-muted" role="status">
          {
            {
              opening: "",
              saved: "Saved",
              changed: "Not saved yet",
              saving: "Saving…",
              failed: "Not saved",
            }[state]
          }
        </span>
        {state === "failed" && (
          <Button look="quiet" onPress={onClose}>
            Close without saving
          </Button>
        )}
        {state === "failed" && draft && (
          <Button look="quiet" onPress={() => saveAs(draft, baseName(path))}>
            Download a copy
          </Button>
        )}
        <Button
          look="primary"
          className="ml-auto"
          onPress={() => (state === "opening" ? onClose() : done.current())}
        >
          Done
        </Button>
      </div>
      <div className="relative min-h-0 flex-1">
        {state === "opening" && (
          <div className="absolute inset-0 grid place-items-center bg-surface text-muted">
            <span className="flex flex-col items-center gap-4">
              <Register state="working" className="size-10" />
              Opening the diagram…
            </span>
          </div>
        )}
        <iframe
          ref={frame}
          title="Diagram editor"
          src={`/drawio/?${params}`}
          sandbox="allow-scripts allow-popups allow-forms allow-modals allow-downloads"
          className="size-full"
        />
      </div>
    </div>
  );
}
