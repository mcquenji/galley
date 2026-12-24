import { BringToFront, Code, Copy, Pencil, Redo2, SendToBack, Trash2, Undo2 } from "lucide-react";
import { type ComponentType, useEffect, useMemo, useState } from "react";
import { Dialog, Modal, ModalOverlay } from "react-aria-components";
import { baseName, dirName, type FileEntry } from "../../shared/doc";
import { type Session, useSession } from "../lib/session";
import { useMedia } from "../lib/theme";
import { ContextMenu, useContextMenu } from "../ui/context-menu";
import { Button, cx, IconButton, Item, Notice, Register } from "../ui/controls";
import { CircuitPanel } from "./CircuitPanel";
import { circuitKind } from "./circuit-kind";
import { isExpression } from "./code";
import { DrawPanel } from "./DrawPanel";
import { drawKind } from "./draw-kind";
import { FlowPanel } from "./FlowPanel";
import { Group, TextBox } from "./fields";
import {
  append,
  follow,
  isOlder,
  PACKAGES,
  type Package,
  remove as removeFrom,
  reorder,
} from "./figure";
import { flowKind } from "./flow-kind";
import type { CanvasKind, Change, Tool } from "./kind";
import { PlotList, PlotPanel } from "./PlotPanel";
import type { PanelProps } from "./panel";
import { plotProblem, readSeries } from "./plot";
import { Stage } from "./Stage";
import { useCanvas, useDrawing, useFigure } from "./use-figure";
import { reason } from "./use-rendering";

const KINDS: Partial<Record<Package, { kind: CanvasKind; Panel: ComponentType<PanelProps> }>> = {
  fletcher: { kind: flowKind, Panel: FlowPanel },
  cetz: { kind: drawKind, Panel: DrawPanel },
  zap: { kind: circuitKind, Panel: CircuitPanel },
};

/** Draws and changes a figure whose code stays an ordinary part of a file. */
export default function FigureEditor({
  session,
  file,
  at,
  onClose,
  onSource,
}: {
  session: Session;
  file: FileEntry;
  /** Where the figure begins in the file. */
  at: number;
  onClose: () => void;
  /** Shows the code instead. */
  onSource: () => void;
}) {
  const { status, unsent } = useSession(session);
  const wide = useMedia("(min-width: 900px)");
  const [chosen, setSelected] = useState<number[]>([]);
  const { open, edit, editFile, steps, undo, redo } = useFigure(
    session,
    file.id,
    at,
    (before, now) => setSelected((items) => follow(before, now, items)),
  );
  const pkg = open?.source.pkg;
  const { kind = null, Panel } = (pkg && KINDS[pkg]) || {};
  const old = open && pkg ? isOlder(open.source.version, PACKAGES[pkg].since) : false;
  const drawn = useDrawing(session, status, dirName(file.path), old ? null : open, kind);
  const canvas = useCanvas(kind, open, drawn);
  const error = drawn.error && reason(drawn.error);
  const [tool, setTool] = useState<Tool | null>(null);
  const [focusKey, setFocusKey] = useState(0);
  const figure = open?.figure ?? null;
  const count = figure?.items.length ?? 0;
  const selected = useMemo(() => chosen.filter((i) => i < count), [chosen, count]);
  const only = selected.length === 1 ? (selected[0] ?? null) : null;
  const item = only === null ? null : (figure?.items[only] ?? null);

  const select = (items: number[]) => {
    setSelected(items);
    setFocusKey(0);
  };
  const change = (c: Change) => {
    edit(c.edits);
    if (c.select) select(c.select);
  };
  /** Plots are set up in a form and have no canvas. */
  const plot = pkg === "lilaq";
  const remove = () => {
    if (plot && figure) {
      edit(removeFrom(figure, selected));
      select([]);
    } else if (canvas) change(canvas.remove(selected));
  };
  const duplicate = () => {
    if (plot && figure && item) {
      edit(append(figure, [item.code]));
      select([count]);
    }
    const c = canvas?.duplicate(selected);
    if (c) change(c);
  };

  const arrange = (to: "front" | "back") => {
    if (!figure || only === null) return;
    edit(reorder(figure, only, to));
    select([to === "front" ? count - 1 : 0]);
  };

  const layered = only !== null && (plot || figure?.form === "block") && count > 1;
  const openItem = (i: number) => {
    setSelected([i]);
    setFocusKey((k) => k + 1);
  };
  const menu = useContextMenu<null>();

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k !== "z" && k !== "y") return;
      e.preventDefault();
      if (k === "y" || e.shiftKey) redo();
      else undo();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  const title = baseName(file.path);
  const groups = useMemo(() => {
    const all = new Map<string, Tool[]>();
    for (const t of kind?.tools ?? []) all.set(t.group, [...(all.get(t.group) ?? []), t]);
    return [...all];
  }, [kind]);
  const pick = (t: Tool) => {
    setSelected([]);
    setTool(tool?.id === t.id ? null : t);
  };
  const toolButton = (t: Tool) => (
    <button
      key={t.id}
      type="button"
      aria-pressed={tool?.id === t.id}
      disabled={!canvas}
      onClick={() => pick(t)}
      className={cx(
        "flex shrink-0 cursor-pointer items-center rounded-control text-ink transition-colors enabled:hover:bg-hover disabled:opacity-50 aria-pressed:bg-cyan-tint",
        wide
          ? "min-h-9 w-full gap-2.5 px-2 py-1 text-left text-sm leading-tight"
          : "h-16 w-18 flex-col justify-center gap-1 text-center text-[11px] leading-tight",
      )}
    >
      {t.icon}
      {t.name}
    </button>
  );

  const panel = figure && (Panel || plot) && (
    <>
      {selected.length > 1 ? (
        <Group>
          <p className="text-sm text-muted">{selected.length} parts selected</p>
        </Group>
      ) : plot ? (
        <PlotPanel
          figure={figure}
          item={only}
          edit={edit}
          focusKey={focusKey}
          onBack={() => select([])}
        />
      ) : (
        Panel && (
          <Panel
            figure={figure}
            geometry={drawn.drawing?.geometry ?? null}
            item={only}
            edit={edit}
            focusKey={focusKey}
          />
        )
      )}
      {item && (
        <Group>
          <CodeBox
            // Another item is another text.
            key={item.i}
            code={item.code}
            known={plot ? readSeries(item) !== null : canvas !== null && item.fn !== ""}
            onChange={(code) => edit([{ from: item.from, to: item.to, insert: code }], true)}
          />
        </Group>
      )}
      {selected.length > 0 && (
        <div className="flex flex-wrap gap-2 px-4 pb-5">
          <Button className="px-3" onPress={duplicate}>
            <Copy /> Duplicate
          </Button>
          <Button className="px-3" onPress={remove}>
            <Trash2 /> Delete
          </Button>
          {layered && (
            <>
              <IconButton label="To the front" onPress={() => arrange("front")}>
                <BringToFront />
              </IconButton>
              <IconButton label="To the back" onPress={() => arrange("back")}>
                <SendToBack />
              </IconButton>
            </>
          )}
        </div>
      )}
    </>
  );

  const list = plot && figure && (
    <PlotList
      figure={figure}
      selected={only}
      onSelect={(i) => {
        select(i === null ? [] : [i]);
        if (wide) setFocusKey(1);
      }}
      edit={edit}
    />
  );

  const problem = !open ? (
    <Trouble
      title="This figure is gone"
      text="Someone removed or replaced its code while it was open."
      action={<Button onPress={onClose}>Close</Button>}
    />
  ) : !figure ? (
    <Trouble
      title="The code cannot be read right now"
      text="A bracket or a comma may be missing. The canvas comes back as soon as the code is complete."
      action={<Button onPress={onSource}>Show the code</Button>}
    />
  ) : old && pkg ? (
    <Trouble
      title={`This figure uses ${pkg} ${open.source.version}`}
      text={`The canvas needs ${PACKAGES[pkg].since} or newer. Updating changes the import for the whole file, and options that were renamed since then may need a fix.`}
      action={
        <Button
          look="primary"
          onPress={() => editFile([{ ...open.source.at, insert: PACKAGES[pkg].version }])}
        >
          Update to {PACKAGES[pkg].version}
        </Button>
      }
    />
  ) : null;

  return (
    <ModalOverlay isOpen isKeyboardDismissDisabled className="fixed inset-0 z-40">
      <Modal className="size-full">
        <Dialog
          aria-label={`Figure ${title}`}
          className="flex size-full flex-col bg-surface pb-[env(safe-area-inset-bottom)] outline-none"
        >
          <header className="flex h-13 shrink-0 items-center gap-1 border-b border-line pr-3 pl-4">
            <span className="min-w-0 truncate font-semibold">{title}</span>
            <span className="ml-2 min-w-0 truncate text-sm text-muted" role="status">
              {status === "offline" ? "Offline" : unsent ? "Saving…" : wide ? "Saved" : ""}
            </span>
            <div className="ml-auto flex items-center gap-1">
              <IconButton label="Undo (Ctrl+Z)" onPress={undo} isDisabled={!steps.undo}>
                <Undo2 />
              </IconButton>
              <IconButton label="Redo (Ctrl+Y)" onPress={redo} isDisabled={!steps.redo}>
                <Redo2 />
              </IconButton>
              {wide && (
                <Button look="quiet" onPress={onSource}>
                  Show the code
                </Button>
              )}
              <Button look="primary" className="ml-1" onPress={onClose}>
                Done
              </Button>
            </div>
          </header>
          {problem ?? (
            <div className="flex min-h-0 flex-1 flex-col min-[900px]:flex-row">
              {wide && plot && (
                <div className="w-52 shrink-0 overflow-y-auto border-r border-line">{list}</div>
              )}
              {wide && groups.length > 0 && (
                <div
                  role="toolbar"
                  aria-label="Things to add"
                  aria-orientation="vertical"
                  className="flex w-46 shrink-0 flex-col gap-3 overflow-y-auto border-r border-line p-2 pb-6"
                >
                  {groups.map(([name, list]) => (
                    <section key={name}>
                      <h3 className="px-2 pt-1.5 pb-1 text-[13px] font-bold">{name}</h3>
                      {list.map(toolButton)}
                    </section>
                  ))}
                </div>
              )}
              <div className="relative min-h-0 min-w-0 flex-1 bg-white">
                <Stage
                  drawing={drawn.drawing}
                  canvas={canvas}
                  selected={selected}
                  onSelect={select}
                  tool={tool}
                  onToolDone={() => setTool(null)}
                  onChange={change}
                  onOpen={openItem}
                  onMenu={(e) => menu.open(e, null)}
                  usual={(canvas && kind?.usual(canvas)) ?? null}
                  nameOf={(i) => (figure && kind ? kind.nameOf(figure, i) : "")}
                  busy={drawn.busy}
                  follow={plot}
                />
                <ContextMenu menu={menu} label="Figure">
                  {() =>
                    selected.length ? (
                      <>
                        {only !== null && (
                          <Item icon={<Pencil />} hint="Enter" onAction={() => openItem(only)}>
                            Edit
                          </Item>
                        )}
                        <Item icon={<Copy />} onAction={duplicate}>
                          Duplicate
                        </Item>
                        {layered && (
                          <Item icon={<BringToFront />} onAction={() => arrange("front")}>
                            To the front
                          </Item>
                        )}
                        {layered && (
                          <Item icon={<SendToBack />} onAction={() => arrange("back")}>
                            To the back
                          </Item>
                        )}
                        <Item icon={<Trash2 />} danger onAction={remove}>
                          Delete
                        </Item>
                      </>
                    ) : (
                      <>
                        <Item
                          icon={<Undo2 />}
                          hint="Ctrl+Z"
                          isDisabled={!steps.undo}
                          onAction={undo}
                        >
                          Undo
                        </Item>
                        <Item
                          icon={<Redo2 />}
                          hint="Ctrl+Y"
                          isDisabled={!steps.redo}
                          onAction={redo}
                        >
                          Redo
                        </Item>
                        <Item icon={<Code />} onAction={onSource}>
                          Show the code
                        </Item>
                      </>
                    )
                  }
                </ContextMenu>
                {!drawn.drawing && !error && (
                  <div className="absolute inset-0 grid place-items-center bg-white">
                    <Register state="working" className="size-10" />
                  </div>
                )}
                {(error || (drawn.drawing && kind && !drawn.drawing.geometry)) && (
                  <div className="absolute bottom-3 left-3 max-w-[min(26rem,calc(100%-10rem))]">
                    <Notice tone={error ? "error" : "warning"}>
                      {(plot && figure && error ? plotProblem(figure, error) : error) ??
                        "This figure can be seen here, but only be changed in the code."}
                    </Notice>
                  </div>
                )}
              </div>
              {wide ? (
                <aside
                  aria-label="Properties"
                  className="w-72 shrink-0 overflow-y-auto border-l border-line"
                >
                  {panel}
                </aside>
              ) : plot ? (
                <div key={only} className="h-[58%] shrink-0 overflow-y-auto border-t border-line">
                  {!selected.length && list}
                  {panel}
                </div>
              ) : selected.length ? (
                <aside
                  aria-label="Properties"
                  className="max-h-[42%] shrink-0 overflow-y-auto border-t border-line"
                >
                  {panel}
                </aside>
              ) : (
                <div
                  role="toolbar"
                  aria-label="Things to add"
                  className="flex shrink-0 overflow-x-auto border-t border-line px-1 py-1 [scrollbar-width:none]"
                >
                  {groups.map(([name, list]) => (
                    <div
                      key={name}
                      role="group"
                      aria-label={name}
                      className="flex border-r border-line px-1 last:border-r-0"
                    >
                      {list.map(toolButton)}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}

/** The item as it is written, for everything the panel has no field for. */
function CodeBox({
  code,
  known,
  onChange,
}: {
  code: string;
  known: boolean;
  onChange: (code: string) => void;
}) {
  return (
    <details open={!known} className="group">
      <summary className="cursor-pointer text-sm font-bold">Code</summary>
      <div className="pt-3">
        <TextBox
          label="Typst"
          value={code}
          mono
          lines={3}
          problem="This is not complete Typst code yet."
          {...(known
            ? { hint: "Any option of the package can be added here." }
            : { hint: "This part can only be changed as code." })}
          onChange={(next) => {
            if (!isExpression(next)) return false;
            onChange(next);
            return true;
          }}
        />
      </div>
    </details>
  );
}

function Trouble({
  title,
  text,
  action,
}: {
  title: string;
  text: string;
  action: React.ReactNode;
}) {
  return (
    <div className="mx-auto flex max-w-md flex-1 flex-col items-start justify-center gap-4 p-6">
      <Register state="warning" className="size-9" />
      <h2 className="text-xl font-extrabold tracking-[-0.02em]">{title}</h2>
      <p className="text-muted">{text}</p>
      {action}
    </div>
  );
}
