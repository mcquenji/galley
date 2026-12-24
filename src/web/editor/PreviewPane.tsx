import {
  Code,
  Contrast,
  LocateFixed,
  Minus,
  Plus,
  RotateCw,
  StretchHorizontal,
} from "lucide-react";
import { type DragEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { api, messageOf } from "../lib/api";
import type { SessionState } from "../lib/session";
import { stored, useDark } from "../lib/theme";
import { ContextMenu, useContextMenu } from "../ui/context-menu";
import { Button, cx, IconButton, Item, MenuLine, Register, toast } from "../ui/controls";
import { useDragged } from "./dragged";

const dimStore = stored<"on" | "off">("dim-pages", "off");

export function PreviewPane({
  id,
  state,
  onReveal,
  onDropFile,
  switcher,
}: {
  id: string;
  state: SessionState;
  onReveal: () => void;
  /** A file was dropped on a page. `find` makes the page tell which source is there. */
  onDropFile: ((path: string, find: () => void) => void) | null;
  /** Leads to other things that can be shown here. */
  switcher?: ReactNode;
}) {
  const { preview, connection, build } = state;
  const frame = useRef<HTMLIFrameElement>(null);
  const [pages, setPages] = useState<{ current: number; total: number; scale: number } | null>(
    null,
  );
  const [dim, setDim] = useState(dimStore.get() === "on");
  const dark = useDark();
  const ready = preview.state === "ready" && connection !== "";
  const busy = useLasting(ready && build.running, 1_500);
  const src = ready
    ? `/api/projects/${id}/preview?connection=${encodeURIComponent(connection)}&key=${encodeURIComponent(preview.key)}`
    : null;

  const menu = useContextMenu<{ x: number; y: number }>();
  const { show: showMenu } = menu;
  const post = (m: object) => frame.current?.contentWindow?.postMessage(m, "*");
  const sendTheme = useRef(() => {});
  sendTheme.current = () => {
    const css = getComputedStyle(document.body);
    // The frame cannot read our variables, so it gets the resolved colors.
    const probe = document.createElement("i");
    document.body.append(probe);
    const color = (name: string) => {
      probe.style.color = `var(${name})`;
      return getComputedStyle(probe).color;
    };
    post({ type: "theme", table: css.backgroundColor, thumb: color("--thumb"), dim: dim && dark });
    probe.remove();
  };
  useEffect(() => {
    const listen = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || !e.data?.galley) return;
      if (e.data.type === "loaded") sendTheme.current();
      if (e.data.type === "pages") setPages(e.data);
      if (e.data.type === "menu") {
        const { x, y } = e.data;
        const box = frame.current.getBoundingClientRect();
        showMenu(box.x + x, box.y + y, { x, y });
      }
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, [showMenu]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: these are what the message depends on
  useEffect(() => sendTheme.current(), [dark, dim]);

  const path = useDragged();
  const [over, setOver] = useState(false);
  const aim = (e: DragEvent, type: "aim" | "find") => {
    const box = e.currentTarget.getBoundingClientRect();
    post({ type, x: e.clientX - box.x, y: e.clientY - box.y });
  };
  const leave = () => {
    setOver(false);
    post({ type: "aim" });
  };

  const toggleDim = () => {
    dimStore.set(dim ? "off" : "on");
    setDim(!dim);
  };
  const restart = () =>
    void api.post(`/projects/${id}/restart`).catch((e) => toast(messageOf(e), "error"));

  return (
    <section aria-label="Preview" className="flex h-full min-w-0 flex-col bg-table">
      <div className="flex h-11 shrink-0 items-center gap-0.5 px-2 pointer-coarse:h-12">
        {switcher}
        <p className="mr-auto pl-1.5 text-sm text-muted tabular-nums">
          {ready && pages && `Page ${pages.current} of ${pages.total}`}
          {busy && <span className="ml-3">Updating…</span>}
        </p>
        {ready && (
          <>
            <IconButton label="Show the cursor's place (Ctrl+J)" onPress={onReveal}>
              <LocateFixed />
            </IconButton>
            {dark && (
              <IconButton label="Dark pages" isActive={dim} onPress={toggleDim}>
                <Contrast />
              </IconButton>
            )}
            <IconButton label="Zoom out" onPress={() => post({ type: "zoom", dir: -1 })}>
              <Minus />
            </IconButton>
            <span className="w-11 text-center text-sm text-muted tabular-nums max-sm:hidden">
              {pages && `${pages.scale}%`}
            </span>
            <IconButton label="Zoom in" onPress={() => post({ type: "zoom", dir: 1 })}>
              <Plus />
            </IconButton>
            <IconButton label="Fit width" onPress={() => post({ type: "fit" })}>
              <StretchHorizontal />
            </IconButton>
          </>
        )}
      </div>
      {ready && build.outdated && !busy && (
        <p role="status" className="bg-magenta-tint px-3.5 py-1.5 text-sm text-magenta">
          These pages are from before the last error.
        </p>
      )}
      <div className="relative min-h-0 flex-1">
        {src ? (
          <iframe
            key={src}
            ref={frame}
            title="Preview"
            src={src}
            // Only for a right click that was meant for the frame while another menu was open.
            onContextMenu={(e) => {
              const box = e.currentTarget.getBoundingClientRect();
              menu.open(e, { x: e.clientX - box.x, y: e.clientY - box.y });
            }}
            sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
            className="absolute inset-0 size-full"
          />
        ) : null}
        {src && path && onDropFile && (
          // The frame would keep the drag to itself, so this lies on top of it.
          // biome-ignore lint/a11y/noStaticElementInteractions: "Insert at the cursor" does the same without a mouse
          <div
            className={cx("absolute inset-0 -outline-offset-2 outline-cyan", over && "outline-2")}
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = "copy";
              setOver(true);
              aim(e, "aim");
            }}
            onDragLeave={leave}
            onDrop={(e) => {
              e.preventDefault();
              onDropFile(path, () => aim(e, "find"));
              leave();
            }}
          >
            {over && (
              <p className="pointer-events-none absolute inset-x-0 bottom-4 mx-auto w-fit rounded-control bg-ink px-3 py-1.5 text-sm text-surface">
                Drop it to insert it below the marked text
              </p>
            )}
          </div>
        )}
        <ContextMenu menu={menu} label="Preview">
          {(at) => (
            <>
              <Item icon={<Code />} onAction={() => post({ type: "find", ...at })}>
                Show this in the source
              </Item>
              <Item icon={<LocateFixed />} hint="Ctrl+J" onAction={onReveal}>
                Show the cursor's place
              </Item>
              <MenuLine />
              <Item icon={<Plus />} onAction={() => post({ type: "zoom", dir: 1 })}>
                Zoom in
              </Item>
              <Item icon={<Minus />} onAction={() => post({ type: "zoom", dir: -1 })}>
                Zoom out
              </Item>
              <Item icon={<StretchHorizontal />} onAction={() => post({ type: "fit" })}>
                Fit width
              </Item>
              {dark && (
                <Item icon={<Contrast />} onAction={toggleDim}>
                  {dim ? "Light pages" : "Dark pages"}
                </Item>
              )}
              <MenuLine />
              <Item icon={<RotateCw />} onAction={restart}>
                Restart preview
              </Item>
            </>
          )}
        </ContextMenu>
        {!src && (
          <div className="grid h-full place-items-center p-8 text-center">
            {preview.state === "none" ? (
              <p className="max-w-xs text-muted">
                There is nothing to show yet. Add a file that ends in{" "}
                {state.latex ? ".typ or .tex" : ".typ"} to this project.
              </p>
            ) : preview.state === "unavailable" ? (
              <p className="max-w-xs text-muted">
                This is a LaTeX document, and this Galley server is only set up for Typst. You can
                edit the source, but not see its pages.
              </p>
            ) : preview.state === "broken" ? (
              <p className="max-w-xs text-muted">
                There are no pages yet, because of an error in the source. The list of problems says
                where it is.
              </p>
            ) : preview.state === "failed" ? (
              <div className="flex max-w-xs flex-col items-center gap-4">
                <p>The preview stopped working.</p>
                <Button onPress={restart}>
                  <RotateCw /> Start it again
                </Button>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-4 text-muted">
                <Register state="working" className="size-10" />
                Setting your pages…
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

/** True once something has been true for a while, so that short moments do not flicker. */
function useLasting(value: boolean, ms: number) {
  const [lasting, setLasting] = useState(false);
  useEffect(() => {
    if (!value) return setLasting(false);
    const timer = window.setTimeout(() => setLasting(true), ms);
    return () => window.clearTimeout(timer);
  }, [value, ms]);
  return lasting;
}
