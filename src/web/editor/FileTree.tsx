import {
  ChevronRight,
  Download,
  FileCode2,
  FileImage,
  FileText,
  FolderPlus,
  MoreHorizontal,
  Pencil,
  Plus,
  Shapes,
  Star,
  TextCursorInput,
  Trash2,
  Type,
  Upload,
} from "lucide-react";
import { type DragEvent, type MouseEvent, type ReactNode, useMemo, useState } from "react";
import { MenuTrigger } from "react-aria-components";
import { diagramSource } from "../../shared/diagrams";
import {
  baseName,
  dirName,
  type FileEntry,
  isDiagramPath,
  isFontPath,
  isImagePath,
  languageOf,
} from "../../shared/doc";
import { messageOf } from "../lib/api";
import type { Peer } from "../lib/session";
import { ContextMenu, useContextMenu } from "../ui/context-menu";
import {
  Avatar,
  Button,
  cx,
  Field,
  IconButton,
  Item,
  MenuList,
  Sheet,
  toast,
} from "../ui/controls";
import { dragged } from "./dragged";
import { canInsert } from "./insert";

export interface FileActions {
  open: (id: string) => void;
  create: (path: string, folder: boolean) => Promise<void>;
  diagram: (folder: string) => void;
  /** Puts a file at the cursor. Null while no document is open. */
  insert: ((f: FileEntry) => void) | null;
  upload: (folder: string, files: File[]) => Promise<void>;
  move: (from: string, to: string) => Promise<void>;
  remove: (path: string) => Promise<void>;
  setMain: (path: string) => Promise<void>;
  download: (f: FileEntry) => void;
}
interface Node {
  path: string;
  name: string;
  file: FileEntry | null;
  children: Node[];
}

function toTree(files: FileEntry[]): Node[] {
  const root: Node = { path: "", name: "", file: null, children: [] };
  const folders = new Map([["", root]]);
  const folder = (path: string): Node => {
    const known = folders.get(path);
    if (known) return known;
    const node: Node = { path, name: baseName(path), file: null, children: [] };
    folders.set(path, node);
    folder(dirName(path)).children.push(node);
    return node;
  };
  for (const f of files)
    if (f.kind === "folder") folder(f.path);
    else
      folder(dirName(f.path)).children.push({
        path: f.path,
        name: baseName(f.path),
        file: f,
        children: [],
      });
  const sort = (n: Node) => {
    n.children.sort(
      (a, b) => Number(Boolean(a.file)) - Number(Boolean(b.file)) || a.name.localeCompare(b.name),
    );
    n.children.forEach(sort);
  };
  sort(root);
  return root.children;
}

const iconOf = (path: string) =>
  isDiagramPath(path) || diagramSource(path) ? (
    <Shapes />
  ) : isImagePath(path) ? (
    <FileImage />
  ) : isFontPath(path) ? (
    <Type />
  ) : languageOf(path) ? (
    <FileText />
  ) : (
    <FileCode2 />
  );

const DRAG_TYPE = "application/x-galley-file";
type Ask =
  | { type: "file" | "folder"; folder: string }
  | { type: "rename"; node: Node }
  | { type: "remove"; node: Node };

export function FileTree({
  files,
  main,
  current,
  peers,
  readOnly,
  actions,
}: {
  files: FileEntry[];
  main: FileEntry | null;
  current: string | null;
  peers: Peer[];
  readOnly: boolean;
  actions: FileActions;
}) {
  const tree = useMemo(() => toTree(files), [files]);
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [ask, setAsk] = useState<Ask | null>(null);
  /** Null for the empty space around the files. */
  const menu = useContextMenu<Node | null>();
  const toggle = (path: string) =>
    setClosed((c) => {
      const next = new Set(c);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  const pick = (folder: string) => {
    const input = Object.assign(document.createElement("input"), { type: "file", multiple: true });
    input.onchange = () => void actions.upload(folder, [...(input.files ?? [])]);
    input.click();
  };
  const drop = (folder: string) =>
    readOnly
      ? {}
      : {
          onDragOver: (e: DragEvent) => {
            if (!e.dataTransfer.types.some((t) => t === DRAG_TYPE || t === "Files")) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = e.dataTransfer.types.includes(DRAG_TYPE) ? "move" : "copy";
            e.currentTarget.setAttribute("data-over", "");
          },
          onDragLeave: (e: DragEvent) => e.currentTarget.removeAttribute("data-over"),
          onDrop: (e: DragEvent) => {
            e.preventDefault();
            e.stopPropagation();
            e.currentTarget.removeAttribute("data-over");
            const from = e.dataTransfer.getData(DRAG_TYPE);
            const to = join(folder, baseName(from));
            if (from && from !== to)
              actions.move(from, to).catch((e) => toast(messageOf(e), "error"));
            else if (e.dataTransfer.files.length)
              void actions.upload(folder, [...e.dataTransfer.files]);
          },
        };

  const addMenu = (folder: string) => [
    <Item key="file" icon={<FileText />} onAction={() => setAsk({ type: "file", folder })}>
      New file
    </Item>,
    <Item key="folder" icon={<FolderPlus />} onAction={() => setAsk({ type: "folder", folder })}>
      New folder
    </Item>,
    <Item key="diagram" icon={<Shapes />} onAction={() => actions.diagram(folder)}>
      New diagram
    </Item>,
    <Item key="upload" icon={<Upload />} onAction={() => pick(folder)}>
      Upload files
    </Item>,
  ];

  /** Everything that can be done with a file or folder. */
  const options = (n: Node) => (
    <>
      {!n.file && !readOnly ? addMenu(n.path) : null}
      {n.file && actions.insert && canInsert(n.path) && n.file.id !== current ? (
        <Item icon={<TextCursorInput />} onAction={() => n.file && actions.insert?.(n.file)}>
          Insert at the cursor
        </Item>
      ) : null}
      {n.file && languageOf(n.path) && n.file.id !== main?.id && !readOnly ? (
        <Item icon={<Star />} onAction={() => void actions.setMain(n.path)}>
          Use as main file
        </Item>
      ) : null}
      {n.file ? (
        <Item icon={<Download />} onAction={() => n.file && actions.download(n.file)}>
          Download
        </Item>
      ) : null}
      {!readOnly ? (
        <Item icon={<Pencil />} onAction={() => setAsk({ type: "rename", node: n })}>
          Rename or move
        </Item>
      ) : null}
      {!readOnly ? (
        <Item icon={<Trash2 />} danger onAction={() => setAsk({ type: "remove", node: n })}>
          Delete
        </Item>
      ) : null}
    </>
  );

  const row = (n: Node, depth: number): ReactNode => {
    const isOpen = !closed.has(n.path);
    const here = n.file ? peers.filter((p) => p.file === n.file?.id) : [];
    return (
      <li key={n.path} onContextMenu={(e) => menu.open(e, n)}>
        <div
          className={cx(
            "group flex items-center rounded-control data-over:outline-2 data-over:outline-cyan",
            n.file && n.file.id === current ? "bg-cyan-tint" : "hover:bg-hover",
          )}
          // Between the files of a folder is inside of it.
          {...drop(n.file ? dirName(n.path) : n.path)}
        >
          <button
            type="button"
            draggable={!readOnly}
            onDragStart={(e) => {
              e.dataTransfer.setData(DRAG_TYPE, n.path);
              e.dataTransfer.effectAllowed = "copyMove";
              if (n.file && canInsert(n.path)) dragged.start(n.path);
            }}
            onClick={() => (n.file ? actions.open(n.file.id) : toggle(n.path))}
            {...(n.file ? {} : { "aria-expanded": isOpen })}
            {...(n.file && n.file.id === current ? { "aria-current": "true" as const } : {})}
            style={{ paddingLeft: 8 + depth * 14 }}
            className="flex h-8 min-w-0 flex-1 items-center gap-2 text-left text-sm pointer-coarse:h-11 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted"
          >
            {n.file ? iconOf(n.path) : <ChevronRight className={isOpen ? "rotate-90" : ""} />}
            <span className="truncate">{n.name}</span>
            {n.file && n.file.id === main?.id && (
              <Star aria-label="Main file" className="!size-3 fill-current !text-cyan" />
            )}
          </button>
          {here.slice(0, 2).map((p) => (
            <Avatar key={p.client} person={p} size="sm" />
          ))}
          <MenuTrigger>
            <IconButton
              label={`Options for ${n.name}`}
              className="size-8 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 pointer-coarse:opacity-100"
            >
              <MoreHorizontal />
            </IconButton>
            <MenuList label="Options">{options(n)}</MenuList>
          </MenuTrigger>
        </div>
        {!n.file && isOpen && n.children.length > 0 && (
          <ul>{n.children.map((c) => row(c, depth + 1))}</ul>
        )}
      </li>
    );
  };

  return (
    <section
      aria-label="Files"
      className="min-h-24 shrink-0 data-over:outline-2 data-over:-outline-offset-2 data-over:outline-cyan"
      {...drop("")}
      {...(readOnly ? {} : { onContextMenu: (e: MouseEvent) => menu.open(e, null) })}
    >
      <div className="flex h-11 items-center justify-between pl-2">
        <h2 className="text-sm font-bold">Files</h2>
        {!readOnly && (
          <MenuTrigger>
            <IconButton label="Add a file">
              <Plus />
            </IconButton>
            <MenuList label="Add a file">{addMenu("")}</MenuList>
          </MenuTrigger>
        )}
      </div>
      <ul>{tree.map((n) => row(n, 0))}</ul>
      <ContextMenu menu={menu}>{(n) => (n ? options(n) : addMenu(""))}</ContextMenu>
      {ask && (
        <AskDialog
          ask={ask}
          ending={main && languageOf(main.path) === "latex" ? "tex" : "typ"}
          actions={actions}
          onClose={() => setAsk(null)}
        />
      )}
    </section>
  );
}

export const join = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);

function AskDialog({
  ask,
  ending,
  actions,
  onClose,
}: {
  ask: Ask;
  /** Of new files that are given none. */
  ending: string;
  actions: FileActions;
  onClose: () => void;
}) {
  const [value, setValue] = useState("node" in ask ? ask.node.path : "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = (fn: () => Promise<void>) => {
    setBusy(true);
    fn().then(onClose, (e: Error) => {
      setError(e.message);
      setBusy(false);
    });
  };
  if (ask.type === "remove")
    return (
      <Sheet title={`Delete "${ask.node.name}"?`} isOpen onClose={onClose}>
        <p className="mb-5 text-muted">
          {ask.node.file ? "The file" : "The folder with everything in it"} is removed for everyone.
          You can get it back from the version history.
        </p>
        {error && <p className="mb-4 text-magenta">{error}</p>}
        <div className="flex gap-2">
          <Button
            look="danger"
            isDisabled={busy}
            onPress={() => run(() => actions.remove(ask.node.path))}
          >
            Delete
          </Button>
          <Button onPress={onClose}>Keep it</Button>
        </div>
      </Sheet>
    );
  const submit = () => {
    const name = value.trim();
    if (ask.type === "rename") {
      if (name === ask.node.path) onClose();
      else run(() => actions.move(ask.node.path, name));
      return;
    }
    const withEnding =
      ask.type === "file" && !baseName(name).includes(".") ? `${name}.${ending}` : name;
    run(() => actions.create(join(ask.folder, withEnding), ask.type === "folder"));
  };
  const labels = {
    file: ["New file", "Create file", `Without an ending it becomes a .${ending} file.`],
    folder: ["New folder", "Create folder", undefined],
    rename: ["Rename or move", "Save", "Write folder/name to move it."],
  } as const;
  const [title, action, hint] = labels[ask.type];
  return (
    <Sheet title={title} isOpen onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Field
          label={ask.type === "rename" ? "Path" : "Name"}
          value={value}
          onChange={(v) => {
            setValue(v);
            setError(null);
          }}
          autoFocus
          {...(hint ? { hint } : {})}
          error={error}
        />
        <Button type="submit" look="primary" isDisabled={!value.trim() || busy}>
          {action}
        </Button>
      </form>
    </Sheet>
  );
}
