import { type EditorState, Text, type TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useBlocker, useNavigate, useParams, useRouteContext } from "@tanstack/react-router";
import {
  AlignLeft,
  ArrowLeft,
  Bold,
  ClipboardPaste,
  Copy,
  CornerDownRight,
  Download,
  Eye,
  FileArchive,
  FolderTree as FilesIcon,
  FileText,
  Heading,
  History as HistoryIcon,
  ImagePlus,
  Images,
  Italic,
  List,
  MoreHorizontal,
  PanelLeft,
  PenLine,
  Redo2,
  RotateCw,
  Scissors,
  Shapes,
  Sigma,
  Undo2,
  UserPlus,
} from "lucide-react";
import {
  lazy,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Button as AriaButton,
  MenuSection,
  MenuTrigger,
  Separator,
  ToggleButton,
  ToggleButtonGroup,
} from "react-aria-components";
import type { UndoManager } from "yjs";
import { callOf, type DiagramSource, diagramSource, importOf } from "../../shared/diagrams";
import {
  baseName,
  dirName,
  extension,
  type FileEntry,
  isDiagramPath,
  isFontPath,
  isImagePath,
  isTextPath,
  type Language,
  languageOf,
  resolvePath,
} from "../../shared/doc";
import { becomesPdf, graphicFolders, graphicOf, sourceOfGraphic } from "../../shared/figures";
import type { Diagnostic } from "../../shared/protocol";
import { DiagramPreview } from "../diagram/DiagramPreview";
import {
  CodeEditor,
  insertAssets,
  insertAssetsBelow,
  insertText,
  MARKS,
  offsetAt,
  prefixLines,
  wrap,
} from "../editor/CodeEditor";
import { DiagramEditor, EMPTY_DIAGRAM } from "../editor/DiagramEditor";
import { type FileActions, FileTree, join } from "../editor/FileTree";
import { type Asset, below, canInsert } from "../editor/insert";
import { belowLatex } from "../editor/insert-latex";
import { toggleHeading, toggleList } from "../editor/latex-edit";
import { NewDiagram, type NewKind } from "../editor/NewDiagram";
import { Outline } from "../editor/Outline";
import { PreviewPane } from "../editor/PreviewPane";
import { ShareDialog } from "../editor/ShareDialog";
import { drawnIn, onlyFigure } from "../figure/new";
import { ApiError, api, download, messageOf, settingsQuery } from "../lib/api";
import { type Peer, Session, type SessionState, useSession } from "../lib/session";
import { setTheme, stored, type Theme, useMedia, useTheme } from "../lib/theme";
import { tidy } from "../lib/tidy";
import { ContextMenu, useContextMenu } from "../ui/context-menu";
import {
  Avatar,
  Button,
  copyText,
  cx,
  Field,
  IconButton,
  Item,
  MenuLine,
  MenuList,
  Register,
  Sheet,
  toast,
} from "../ui/controls";
import { SettingsSection } from "../ui/settings";

type Place = Parameters<Session["onGoto"]>[0];
type Pane = "files" | "write" | "preview";

const FigureEditor = lazy(() => import("../figure/FigureEditor"));

export function EditorPage() {
  const { id } = useParams({ from: "/app/p/$id" });
  const { me } = useRouteContext({ from: "/app" });
  const [session, setSession] = useState<Session | null>(null);
  useEffect(() => {
    const s = new Session(id, me);
    setSession(s);
    return () => {
      setSession(null);
      s.close();
    };
  }, [id, me]);
  return session ? <Editor key={session.id} session={session} /> : null;
}

function Editor({ session }: { session: Session }) {
  const id = session.id;
  const state = useSession(session);
  const client = useQueryClient();
  const { me } = useRouteContext({ from: "/app" });
  const wide = useMedia("(min-width: 900px)");
  const [pane, setPane] = useState<Pane>("write");
  const [sidebar, setSidebar] = useState(sidebarStore.get() === "open");
  const [split, setSplit] = useState(() => Number(splitStore.get()) || 50);
  const [chosen, setChosen] = useState<string | null>(null);
  const [problems, setProblems] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [renaming, setRenaming] = useState(false);
  /** The draw.io file that is open, by its id: it may be renamed meanwhile. */
  const [diagram, setDiagram] = useState<string | null>(null);
  /** Its last state. If it is deleted, the editor stays open: it may hold unsaved work. */
  const drawn = useRef<FileEntry>(undefined);
  const [picking, setPicking] = useState<{ folder: string; insert: boolean } | null>(null);
  /** The figure on the canvas: its file, and where its code begins. */
  const [figure, setFigure] = useState<{ file: string; at: number } | null>(null);
  /** What stands beside the source of a diagram. */
  const [beside, setBeside] = useState<"diagram" | "document">("diagram");
  const [broken, setBroken] = useState<Diagnostic | null>(null);
  /** The file from which the user went to edit a diagram. */
  const [back, setBack] = useState<string | null>(null);
  const view = useRef<EditorView | null>(null);
  const jump = useRef<{ file: string; at: (v: EditorView) => number } | null>(null);
  /** The menu of the source. */
  const menu = useContextMenu<null>();
  const readOnly = state.role === "viewer";
  const { files, main, diagnostics } = state;
  const file = files.find((f) => f.id === chosen && f.kind !== "folder") ?? main;
  /** What the open file is written in, if it is part of a document. */
  const language = file?.kind === "text" ? languageOf(file.path) : null;

  useEffect(() => {
    document.title = state.name ? `${state.name} - Galley` : "Galley";
    return () => {
      document.title = "Galley";
    };
  }, [state.name]);
  useEffect(() => session.setOpenFile(file?.id ?? null), [session, file?.id]);
  useEffect(() => {
    session.onVersions = () => void client.invalidateQueries({ queryKey: ["versions", id] });
    return () => void client.invalidateQueries({ queryKey: ["library"] });
  }, [session, client, id]);
  // Leaving waits for the last changes to arrive, and asks if they do not.
  useBlocker({
    shouldBlockFn: async () => {
      if (session.get().closed) return false;
      const { left, file } = live.current;
      await Promise.race([left(file?.id), new Promise((r) => setTimeout(r, 1_500))]);
      if (await session.flush(2_000)) return false;
      return !window.confirm(
        "Your last changes have not been saved. If you leave now, they are lost.\n\nLeave anyway?",
      );
    },
    enableBeforeUnload: () => session.get().unsent && !session.get().closed,
  });

  // ── Moving around ──────────────────────────────────────────────────────

  const go = useCallback((v: EditorView, at: number) => {
    v.dispatch({
      selection: { anchor: Math.min(at, v.state.doc.length) },
      effects: [],
      scrollIntoView: true,
    });
    v.focus();
  }, []);
  /** Opens a file, at a place if one is given. */
  const open = useCallback(
    (fileId: string, at?: (v: EditorView) => number) => {
      setPane("write");
      if (at && fileId === file?.id && view.current) return go(view.current, at(view.current));
      jump.current = at ? { file: fileId, at } : null;
      setChosen(fileId);
    },
    [file?.id, go],
  );
  const onView = useCallback(
    (v: EditorView | null) => {
      view.current = v;
      const j = jump.current;
      if (v && j) {
        jump.current = null;
        requestAnimationFrame(() => go(v, j.at(v)));
      }
    },
    [go],
  );
  useEffect(() => {
    session.onGoto = (g) => {
      const answer = asked.current;
      asked.current = null;
      if (answer) answer(g);
      else open(g.fileId, (v) => offsetAt(v.state.doc, g));
    };
  }, [session, open]);

  /** Waits for the place that something was dropped on, instead of going there. */
  const asked = useRef<((g: Place) => void) | null>(null);

  const reveal = useCallback(() => {
    const v = view.current;
    if (!v || !file) return;
    session
      .request("reveal", session.position(file.id, v.state.selection.main.head))
      .catch(() => {});
  }, [session, file]);
  /** The same, wherever the preview is hidden right now. */
  const revealBeside = () => {
    setPane("preview");
    setBeside("document");
    reveal();
  };
  const definition = (offset: number) => {
    if (!file) return;
    session
      .request("definition", session.position(file.id, offset))
      .then((d) => d && open(d.fileId, (v) => offsetAt(v.state.doc, d)))
      .catch(() => {});
  };
  const format = () => {
    if (file && !readOnly) tidy(session, file.id).catch((e) => toast(messageOf(e), "error"));
  };

  // ── Tidying up on save ─────────────────────────────────────────────────

  const { data: settings } = useQuery(settingsQuery);
  const tidyOnSave = (fileId: string) => {
    const f = files.find((x) => x.id === fileId);
    if (!settings?.formatOnSave || readOnly || !f || !languageOf(f.path)) return;
    // Quietly: nobody asked for it right now, and the next save tries again.
    return tidy(session, fileId).catch(() => {});
  };
  /** Galley saves all the time, so a file counts as saved when its writer turns away from it. */
  const left = (fileId: string | undefined) =>
    fileId &&
    session.untidy.has(fileId) &&
    !state.peers.some((p) => p.file === fileId && p.id !== me.id)
      ? tidyOnSave(fileId)
      : undefined;
  const live = useRef({ left, file });
  live.current = { left, file };
  const writing = wide || pane === "write" ? file?.id : undefined;
  useEffect(() => () => void live.current.left(writing), [writing]);
  useEffect(() => {
    const hidden = () => {
      if (document.visibilityState === "hidden") void live.current.left(live.current.file?.id);
    };
    document.addEventListener("visibilitychange", hidden);
    return () => document.removeEventListener("visibilitychange", hidden);
  }, []);

  // ── Files ──────────────────────────────────────────────────────────────

  /** Adds a file under a name that is free, also if someone else takes the first choice just now. */
  const add = async (path: string, data: Blob) => {
    const taken = [...session.get().files];
    for (let tries = 1; ; tries++) {
      const free = freeName(taken, path);
      const q = new URLSearchParams({ path: free, replaces: "" });
      try {
        return await api.put<{ id: string; path: string }>(`/projects/${id}/upload?${q}`, data);
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 409) || tries === 10) throw e;
        taken.push({ id: "", kind: "blob", path: free });
      }
    }
  };
  const upload = async (folder: string, list: File[]) => {
    const done: { id: string; path: string }[] = [];
    for (const f of list) {
      try {
        // Some systems take letters and their accents apart, and the project does not.
        const name =
          f.name
            .replace(/[\\/:*?"<>|]/g, "-")
            .normalize("NFC")
            .trim() || "file";
        done.push(await add(join(folder, name), f));
      } catch (e) {
        toast(`${f.name}: ${messageOf(e)}`, "error");
      }
    }
    return done;
  };
  /** A new text file arrives through the room, a moment after the server made it. */
  const arrived = async (fileId: string) => {
    for (let i = 0; i < 100 && !session.text(fileId); i++)
      await new Promise((r) => setTimeout(r, 50));
  };
  /** Where the paths in a LaTeX document start, whichever file of it they are in. */
  const latexMain = main && languageOf(main.path) === "latex" ? main : file;
  const fromMain = (path: string) => {
    const here = latexMain ? dirName(latexMain.path).split("/").filter(Boolean) : [];
    const there = path.split("/");
    let same = 0;
    while (same < here.length && here[same] === there[same]) same++;
    return [...here.slice(same).map(() => ".."), ...there.slice(same)].join("/");
  };
  /** A path as the open file has to write it. */
  const relative = (path: string, from = file) => {
    if (from && languageOf(from.path) === "latex") return fromMain(path);
    const here = from ? dirName(from.path) : "";
    return !here ? path : path.startsWith(`${here}/`) ? path.slice(here.length + 1) : `/${path}`;
  };
  const assetOf = (f: { id: string; path: string }, from = file): Asset => ({
    path: relative(f.path, from),
    text: session.text(f.id)?.toString(),
  });
  /** A file that another one can use. Nothing can be put into itself. */
  const assetAt = (path: string, from = file) => {
    const f = files.find((x) => x.path === path && x.kind !== "folder");
    return f && f.id !== from?.id && canInsert(path) ? assetOf(f, from) : null;
  };
  const uploadAssets = async (list: File[]) => {
    const made = await upload(list.every((f) => isImagePath(f.name)) ? "images" : "", list);
    const texts = made.filter((f) => isTextPath(f.path));
    await Promise.all(texts.map((f) => arrived(f.id)));
    if (made.some((f) => isFontPath(f.path)))
      toast(
        language === "latex"
          ? "The font is in the project. Use it with the fontspec package: \\setmainfont{…}"
          : 'The font is in the project. Use it by its name: #set text(font: "…")',
      );
    return made.map((f) => assetOf(f));
  };
  /** Puts files at the cursor, unless the user went to another file while they were being made. */
  const insertHere = (assets: Asset[]) => {
    if (!assets.length) return;
    if (live.current.file?.id === file?.id && view.current)
      insertAssets(view.current, undefined, assets);
    else toast("Added to the project, but not inserted, because another file is open now.");
  };
  /** Puts a file below the text of the page that it was dropped on. */
  const dropOnPage = async (path: string, find: () => void) => {
    const g = await new Promise<Place | null>((answer) => {
      asked.current = answer;
      find();
      setTimeout(() => {
        if (asked.current === answer) asked.current = null;
        answer(null);
      }, 1_500);
    });
    const target = g && files.find((f) => f.id === g.fileId);
    const text = target && session.text(target.id)?.toString();
    const asset = target && assetAt(path, target);
    if (g && target?.id && asset && text != null) {
      const at = (doc: Text) => offsetAt(doc, g);
      const place = languageOf(target.path) === "latex" ? belowLatex : below;
      if (place(text, at(Text.of(text.split("\n")))) !== null)
        return open(target.id, (v) => {
          insertAssetsBelow(v, at(v.state.doc), [asset]);
          return v.state.selection.main.head;
        });
    }
    toast("That part of the page is not written as text. Drop the file into the source.", "error");
  };
  const pickImages = () => {
    const input = Object.assign(document.createElement("input"), {
      type: "file",
      multiple: true,
      accept: "image/*",
    });
    input.onchange = async () => {
      insertHere(await uploadAssets([...(input.files ?? [])]));
    };
    input.click();
  };
  /** In LaTeX, two figures of the same name would end up as the same PDF. */
  const free = (path: string) =>
    freeName(
      files.concat(
        main && languageOf(main.path) === "latex"
          ? files
              .filter((f) => becomesPdf(f.path) && graphicOf(f.path) === graphicOf(path))
              .map((f) => ({ ...f, path }))
          : [],
      ),
      path,
    );
  const newDiagram = async (kind: NewKind, folder: string, insert: boolean) => {
    setPicking(null);
    const put = (path: string, text?: string) => insertHere([{ path: relative(path), text }]);
    if (kind && "pkg" in kind) {
      const path = free(join(insert ? "figures" : folder, `${kind.stem}.typ`));
      try {
        const r = await api.post<{ id: string }>(`/projects/${id}/files`, {
          path,
          text: kind.code,
        });
        await arrived(r.id);
        if (insert) put(path, kind.code);
        setFigure({ file: r.id, at: drawnIn(kind.code)[0]?.from ?? 0 });
      } catch (e) {
        toast(messageOf(e), "error");
      }
      return;
    }
    try {
      if (kind) {
        const path = free(join(folder, `diagram.${kind.endings[0]}`));
        const r = await api.post<{ id: string }>(`/projects/${id}/files`, {
          path,
          text: kind.example,
        });
        if (insert) put(path);
        return openSource(r.id);
      }
      const empty = new Blob([EMPTY_DIAGRAM], { type: "image/svg+xml" });
      const r = await add(free(join(folder, "diagram.drawio.svg")), empty);
      if (insert) put(r.path);
      setDiagram(r.id);
    } catch (e) {
      toast(messageOf(e), "error");
    }
  };
  /** Opens a diagram that is written as text, and remembers the way back. */
  const openSource = (fileId: string) => {
    setBack(file?.id ?? null);
    open(fileId);
  };
  /** The file that a path in the open file means. */
  const fileAt = (written: string) => {
    if (language === "latex") return pictureAt(written);
    const path = resolvePath(file ? dirName(file.path) : "", written);
    return files.find((f) => f.path === path);
  };
  /** What a picture in a LaTeX document is made from. */
  const pictureAt = (written: string) => {
    if (!latexMain) return;
    const paths = new Set(files.filter((f) => f.kind !== "folder").map((f) => f.path));
    for (const folder of graphicFolders(
      latexMain.path,
      session.text(latexMain.id)?.toString() ?? "",
    )) {
      const wanted = resolvePath(folder, written);
      const source = wanted && sourceOfGraphic(wanted, paths);
      if (source) return files.find((f) => f.path === source);
    }
  };
  const madeFrom = (written: string) => {
    const path = pictureAt(written)?.path;
    if (!path) return null;
    if (extension(path) === "typ") return "figure";
    return isDiagramPath(path) || diagramSource(path) ? "diagram" : null;
  };
  const openDiagram = (written: string) => {
    const found = fileAt(written);
    if (found && diagramSource(found.path)) openSource(found.id);
    else if (found) setDiagram(found.id);
    else toast(`There is no diagram at "${written}".`, "error");
  };
  const figureIn = (written: string) => {
    const f = fileAt(written);
    const at = f ? onlyFigure(session.text(f.id)?.toString() ?? "") : null;
    return f && at !== null ? { file: f.id, at } : null;
  };
  const openFigure = (where: number | string) => {
    if (typeof where === "string") {
      const drawn = figureIn(where);
      const source = !drawn && fileAt(where);
      return source ? openSource(source.id) : setFigure(drawn);
    }
    const text = (file && session.text(file.id)?.toString()) ?? "";
    const found = drawnIn(text).find((f) => f.from <= where && where <= f.to);
    if (file && found) setFigure({ file: file.id, at: found.from });
  };
  const actions: FileActions = {
    open: (fileId) => open(fileId),
    create: async (path, folder) => {
      const r = await api.post<{ id: string }>(`/projects/${id}/files`, {
        path,
        text: folder ? null : "",
      });
      if (!folder) open(r.id);
    },
    diagram: (folder) => setPicking({ folder, insert: false }),
    insert:
      language && !readOnly
        ? (f) => {
            setPane("write");
            if (view.current) insertAssets(view.current, undefined, [assetOf(f)]);
          }
        : null,
    upload: async (folder, list) => void (await upload(folder, list)),
    move: async (from, to) => {
      const { references: n } = await api.post<{ references: number }>(`/projects/${id}/move`, {
        from,
        to,
      });
      if (n) toast(`Updated ${n} ${n === 1 ? "path" : "paths"} in the source.`);
    },
    remove: async (path) => void (await api.post(`/projects/${id}/remove`, { path })),
    setMain: async (path) => {
      await api.post(`/projects/${id}/main`, { path }).catch((e) => toast(messageOf(e), "error"));
    },
    download: (f) => {
      const a = document.createElement("a");
      a.download = baseName(f.path);
      a.href =
        f.kind === "blob"
          ? `${blobUrl(id, f)}&download`
          : URL.createObjectURL(new Blob([session.text(f.id)?.toString() ?? ""]));
      a.click();
    },
  };

  const written = file && diagramSource(file.path);
  const drawing = written && !readOnly && state.loaded ? written : null;
  const marks = useMemo(
    () =>
      diagnostics
        .concat(broken && broken.fileId === file?.id ? broken : [])
        .filter((d) => d.fileId === file?.id),
    [diagnostics, broken, file?.id],
  );
  const copyCode = () => {
    if (!file || !written) return;
    if (main && languageOf(main.path) === "latex")
      return void copyText(
        `\\includegraphics[width=\\linewidth]{${graphicOf(fromMain(file.path))}}\n`,
        "Copied. Paste it where the diagram belongs.",
      );
    void copyText(
      `${importOf(written)}\n#${callOf(written, `/${file.path}`)}\n`,
      "Copied. Paste it where the diagram belongs.",
    );
  };
  const figureFile = figure && files.find((f) => f.id === figure.file);
  const closeFigure = () => {
    void left(figure?.file);
    setFigure(null);
  };
  const found = files.find((f) => f.id === diagram);
  if (found && !readOnly) drawn.current = found;
  const diagramFile = drawn.current?.id === diagram ? drawn.current : undefined;
  const errors = diagnostics.filter((d) => d.severity === "error").length;
  const warnings = diagnostics.length - errors;
  const openPeer = (p: Peer) => p.file && open(p.file);

  const canvas = diagram && diagramFile && (
    <DiagramEditor
      key={diagram}
      path={diagramFile.path}
      source={blobUrl(id, diagramFile)}
      hash={diagramFile.hash ?? ""}
      save={async (svg, replaces) => {
        const q = new URLSearchParams({ path: diagramFile.path, replaces: replaces.join() });
        await api.put(`/projects/${id}/upload?${q}`, svg);
      }}
      onClose={() => {
        drawn.current = undefined;
        setDiagram(null);
      }}
    />
  );

  // The same element around it and its key keep the canvas as it is, with its unsaved work.
  if (state.closed)
    return (
      <div>
        <Closed
          reason={state.closed}
          opened={state.loaded}
          unsaved={state.unsent ? files.filter((f) => session.unsentFiles.has(f.id)) : []}
          download={actions.download}
        />
        {canvas}
      </div>
    );

  const tree = (
    <div className="flex h-full flex-col gap-3 overflow-y-auto bg-surface p-2">
      <FileTree
        files={files}
        main={main}
        current={file?.id ?? null}
        peers={state.peers}
        readOnly={readOnly}
        actions={actions}
      />
      {file && language && (
        <Outline session={session} file={file} onOpen={(at) => open(file.id, () => at)} />
      )}
    </div>
  );
  const diagramOf = (f: FileEntry, kind: DiagramSource, header?: ReactNode) => (
    <DiagramPreview
      key={f.id}
      session={session}
      status={state.status}
      file={f}
      kind={kind}
      header={header}
      onProblem={setBroken}
    />
  );
  const mark = (kind: "bold" | "italic" | "math") =>
    view.current && language && wrap(view.current, ...MARKS[language][kind]);
  /** Typst marks the beginning of lines, and LaTeX puts commands around them. */
  const lines = (marker: string, latex: (state: EditorState) => TransactionSpec | null) => {
    const v = view.current;
    if (!v) return;
    if (language !== "latex") return prefixLines(v, marker);
    const spec = latex(v.state);
    if (spec) v.dispatch(spec);
    v.focus();
  };
  const code = (
    <section aria-label="Source" className="flex h-full min-w-0 flex-col bg-surface">
      <div className="flex h-11 shrink-0 items-center border-b border-line pr-1.5 pl-1.5 pointer-coarse:h-12">
        {wide && (
          <IconButton
            label={sidebar ? "Hide files" : "Show files"}
            onPress={() => {
              sidebarStore.set(sidebar ? "closed" : "open");
              setSidebar(!sidebar);
            }}
          >
            <PanelLeft />
          </IconButton>
        )}
        <span className="min-w-0 flex-1 truncate px-1.5 text-sm font-medium">{file?.path}</span>
        {readOnly && <span className="px-2 text-sm text-muted">View only</span>}
        {written && (
          <Tool label="Copy the code that shows this diagram" run={copyCode}>
            <Copy />
          </Tool>
        )}
        {written && back && back !== file.id && files.some((f) => f.id === back) && (
          <Button look="quiet" onPress={() => open(back)}>
            Done
          </Button>
        )}
        {language && !readOnly && view && (
          <div role="toolbar" aria-label="Write" className="flex">
            {wide && (
              <>
                <Tool label="Bold (Ctrl+B)" run={() => mark("bold")}>
                  <Bold />
                </Tool>
                <Tool label="Italic (Ctrl+I)" run={() => mark("italic")}>
                  <Italic />
                </Tool>
                <Tool label="Heading" run={() => lines("= ", toggleHeading)}>
                  <Heading />
                </Tool>
                <Tool label="List" run={() => lines("- ", toggleList)}>
                  <List />
                </Tool>
                <Tool label="Equation" run={() => mark("math")}>
                  <Sigma />
                </Tool>
              </>
            )}
            <Tool label="Insert picture" run={pickImages}>
              <ImagePlus />
            </Tool>
            <Tool
              label="Insert diagram"
              run={() => setPicking({ folder: "diagrams", insert: true })}
            >
              <Shapes />
            </Tool>
            <Tool label="Tidy up the source (Shift+Alt+F)" run={format}>
              <AlignLeft />
            </Tool>
          </div>
        )}
      </div>
      {!wide && drawing && file && (
        <div className="h-[34%] shrink-0 border-b border-line">{diagramOf(file, drawing)}</div>
      )}
      <div className="min-h-0 flex-1">
        {!state.loaded ? (
          <div className="grid h-full place-items-center">
            <Register state="working" className="size-10" />
          </div>
        ) : !file ? (
          <div className="p-8 text-muted">This project has no files. Add one under Files.</div>
        ) : file.kind === "text" ? (
          <CodeEditor
            key={file.id}
            session={session}
            file={file}
            readOnly={readOnly}
            diagnostics={marks}
            onView={onView}
            onPoint={() => wide && reveal()}
            onReveal={revealBeside}
            onMenu={(e) => menu.open(e, null)}
            onSave={() => void tidyOnSave(file.id)}
            onFormat={format}
            onDefinition={definition}
            onFiles={uploadAssets}
            assetAt={assetAt}
            onDiagram={openDiagram}
            holdsFigure={(path) => figureIn(path) !== null}
            madeFrom={madeFrom}
            onFigure={openFigure}
          />
        ) : (
          <BlobView
            project={id}
            file={file}
            readOnly={readOnly}
            onEdit={() => setDiagram(file.id)}
            onDownload={() => actions.download(file)}
          />
        )}
      </div>
      <ContextMenu menu={menu} label="Source">
        {() =>
          view.current && (
            <SourceMenu
              view={view.current}
              language={language}
              onDefinition={definition}
              onReveal={revealBeside}
              onPicture={pickImages}
              onDiagram={() => setPicking({ folder: "diagrams", insert: true })}
              onFormat={format}
            />
          )
        }
      </ContextMenu>
      {problems && (
        <Problems
          items={diagnostics}
          language={main ? languageOf(main.path) : null}
          onOpen={(d) => d.fileId && open(d.fileId, (v) => offsetAt(v.state.doc, d.from))}
          onClose={() => setProblems(false)}
        />
      )}
      {!wide && file && (language || drawing) && !readOnly && (
        <SymbolBar
          view={view}
          history={session.undoManager(file.id)}
          symbols={drawing ? DIAGRAM_SYMBOLS : language === "latex" ? LATEX_SYMBOLS : SYMBOLS}
        />
      )}
    </section>
  );
  const besides = wide && drawing && file;
  const aside = Boolean(besides) && beside === "diagram";
  const preview = (
    <div className="relative h-full">
      <Shown when={!aside}>
        <PreviewPane
          id={id}
          state={state}
          onReveal={reveal}
          onDropFile={readOnly ? null : (path, find) => void dropOnPage(path, find)}
          switcher={besides && <Beside value={beside} onChange={setBeside} />}
        />
      </Shown>
      {besides && (
        <Shown when={aside}>
          {diagramOf(file, drawing, <Beside value={beside} onChange={setBeside} />)}
        </Shown>
      )}
    </div>
  );

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-surface">
      <header className="flex h-13 shrink-0 items-center gap-1 border-b border-line px-2">
        <Link
          to="/"
          search={{}}
          aria-label="Back to all documents"
          className="grid size-9 shrink-0 place-items-center rounded-control text-muted hover:bg-hover hover:text-ink pointer-coarse:size-11"
        >
          <ArrowLeft className="size-[18px]" />
        </Link>
        <AriaButton
          isDisabled={readOnly}
          onPress={() => setRenaming(true)}
          aria-label={`Rename ${state.name}`}
          className="min-w-0 truncate rounded-control px-2 py-1.5 text-left text-base font-bold tracking-[-0.01em] not-disabled:hover:bg-hover"
        >
          {state.name || "\u00a0"}
        </AriaButton>
        <Status
          state={state}
          errors={errors}
          warnings={warnings}
          compact={!wide}
          onPress={() => {
            setPane("write");
            setProblems(!problems || (!wide && pane !== "write"));
          }}
        />
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <div className="flex -space-x-1.5">
            {uniquePeers(state.peers)
              .slice(0, wide ? 5 : 2)
              .map((p) => (
                <AriaButton
                  key={p.client}
                  onPress={() => openPeer(p)}
                  aria-label={`Go to ${p.name}`}
                  className="rounded-full ring-2 ring-surface"
                >
                  <Avatar person={p} />
                </AriaButton>
              ))}
          </div>
          {wide && (
            <>
              <Link
                to="/p/$id/history"
                params={{ id }}
                search={{}}
                className="inline-flex h-9 items-center gap-2 rounded-control px-3 text-sm font-medium hover:bg-hover"
              >
                <HistoryIcon className="size-4" /> History
              </Link>
              <Button look="quiet" onPress={() => setSharing(true)}>
                <UserPlus /> Share
              </Button>
            </>
          )}
          <ExportMenu id={id} compact={!wide} />
          <MoreMenu id={id} compact={!wide} onShare={() => setSharing(true)} />
        </div>
      </header>
      {state.status === "online" && readOnly && state.unsent && (
        <p role="status" className="bg-yellow-tint px-4 py-2 text-sm text-yellow">
          You can only view this project now. Your last changes are not saved: copy what you need
          before you leave.
        </p>
      )}
      {state.status === "offline" && (
        <p role="status" className="bg-yellow-tint px-4 py-2 text-sm text-yellow">
          {state.unsent
            ? "You are offline. Keep this tab open: your changes are sent as soon as the connection is back."
            : "You are offline. Trying to connect again…"}
        </p>
      )}

      {wide ? (
        <div className="flex min-h-0 flex-1">
          {sidebar && <aside className="w-60 shrink-0 border-r border-line">{tree}</aside>}
          <Split value={split} onChange={setSplit} left={code} right={preview} />
        </div>
      ) : (
        <>
          <div className="relative min-h-0 flex-1">
            <Shown when={pane === "files"}>{tree}</Shown>
            <Shown when={pane === "write"}>{code}</Shown>
            <Shown when={pane === "preview"}>{preview}</Shown>
          </div>
          <nav
            aria-label="Views"
            className="flex shrink-0 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)]"
          >
            <Tab active={pane === "files"} onPress={() => setPane("files")} icon={<FilesIcon />}>
              Files
            </Tab>
            <Tab active={pane === "write"} onPress={() => setPane("write")} icon={<PenLine />}>
              Write
            </Tab>
            <Tab active={pane === "preview"} onPress={() => setPane("preview")} icon={<Eye />}>
              Preview
            </Tab>
          </nav>
        </>
      )}

      {sharing && (
        <ShareDialog
          project={{ id, name: state.name, role: state.role }}
          meId={me.id}
          onClose={() => setSharing(false)}
        />
      )}
      {renaming && <RenameDialog id={id} name={state.name} onClose={() => setRenaming(false)} />}
      {picking && (
        <NewDiagram
          onPick={(kind) => void newDiagram(kind, picking.folder, picking.insert)}
          onClose={() => setPicking(null)}
        />
      )}
      {figure && figureFile && !readOnly && (
        <Suspense>
          <FigureEditor
            key={`${figure.file} ${figure.at}`}
            session={session}
            file={figureFile}
            at={figure.at}
            onClose={closeFigure}
            onSource={() => {
              closeFigure();
              open(figure.file, () => figure.at);
            }}
          />
        </Suspense>
      )}
      {canvas}
    </div>
  );
}

const sidebarStore = stored<"open" | "closed">("files", "open");
const splitStore = stored<string>("split", "50");
const blobUrl = (project: string, f: FileEntry) =>
  `/api/projects/${project}/blob/${f.hash}?name=${encodeURIComponent(baseName(f.path))}`;
const uniquePeers = (peers: Peer[]) => [...new Map(peers.map((p) => [p.id, p])).values()];

/** The path itself, or with a number before the ending when it is taken. */
function freeName(files: FileEntry[], path: string) {
  const taken = new Set(files.map((f) => f.path.toLowerCase()));
  const folder = dirName(path);
  const [, stem = "file", ending = ""] =
    /^(.+?)((?:\.drawio)?\.[^.]*)?$/i.exec(baseName(path)) ?? [];
  for (let n = 1; ; n++) {
    const p = join(folder, n === 1 ? `${stem}${ending}` : `${stem}-${n}${ending}`);
    if (!taken.has(p.toLowerCase())) return p;
  }
}

function Tool({ label, run, children }: { label: string; run: () => void; children: ReactNode }) {
  return (
    <IconButton label={label} onPress={run} className="size-8 pointer-coarse:size-10">
      {children}
    </IconButton>
  );
}

function Shown({ when, children }: { when: boolean; children: ReactNode }) {
  // Hidden panes keep their size, so the preview does not lose its place.
  return (
    <div inert={!when} className={cx("absolute inset-0", !when && "invisible")}>
      {children}
    </div>
  );
}

function Tab({
  active,
  onPress,
  icon,
  children,
}: {
  active: boolean;
  onPress: () => void;
  icon: ReactNode;
  children: string;
}) {
  return (
    <AriaButton
      onPress={onPress}
      {...(active ? { "aria-current": "page" as const } : {})}
      className={cx(
        "flex h-13 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-medium [&_svg]:size-5",
        active ? "text-cyan" : "text-muted",
      )}
    >
      {icon}
      {children}
    </AriaButton>
  );
}

function Status({
  state,
  errors,
  warnings,
  compact,
  onPress,
}: {
  state: SessionState;
  errors: number;
  warnings: number;
  compact: boolean;
  onPress: () => void;
}) {
  const starting = state.preview.state === "starting" || !state.loaded;
  const count = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
  const [mark, text] = starting
    ? (["working", "Starting"] as const)
    : errors
      ? (["error", count(errors, "error")] as const)
      : warnings
        ? (["warning", count(warnings, "warning")] as const)
        : (["good", "No problems"] as const);
  return (
    <AriaButton
      onPress={onPress}
      isDisabled={starting}
      aria-label={`${text}. Show the list of problems`}
      className="flex h-9 shrink-0 items-center gap-2 rounded-control px-2 text-sm font-medium not-disabled:hover:bg-hover pointer-coarse:h-11"
    >
      <Register state={mark} />
      <span
        className={cx(
          mark === "error" ? "text-magenta" : mark === "warning" ? "text-yellow" : "text-muted",
        )}
      >
        {compact ? errors || warnings || "" : text}
      </span>
    </AriaButton>
  );
}

function Problems({
  items,
  language,
  onOpen,
  onClose,
}: {
  items: Diagnostic[];
  language: Language | null;
  onOpen: (d: Diagnostic) => void;
  onClose: () => void;
}) {
  return (
    <section
      aria-label="Problems"
      className="flex max-h-[40%] shrink-0 flex-col border-t border-line"
    >
      <div className="flex h-10 shrink-0 items-center justify-between pr-1.5 pl-3.5">
        <h2 className="text-sm font-bold">Problems</h2>
        <Button look="quiet" className="h-8 pointer-coarse:h-10" onPress={onClose}>
          Hide
        </Button>
      </div>
      <ul className="overflow-y-auto pb-2">
        {items.length === 0 && (
          <li className="px-3.5 pb-1 text-sm text-muted">
            {language === "latex" ? "LaTeX" : "Typst"} found nothing to complain about.
          </li>
        )}
        {items.map((d, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the list is replaced as a whole
          <li key={i}>
            <button
              type="button"
              disabled={!d.fileId}
              onClick={() => onOpen(d)}
              className="flex w-full gap-3 px-3.5 py-2 text-left text-sm enabled:hover:bg-hover"
            >
              <span
                aria-hidden="true"
                className={cx(
                  "mt-1.5 size-2 shrink-0 rounded-full",
                  d.severity === "error" ? "bg-magenta" : "bg-yellow",
                )}
              />
              <span className="min-w-0">
                <span className="block break-words whitespace-pre-wrap">{d.message}</span>
                <span className="text-muted">
                  {d.path}, line {d.from.line + 1}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Beside({
  value,
  onChange,
}: {
  value: "diagram" | "document";
  onChange: (v: "diagram" | "document") => void;
}) {
  return (
    <ToggleButtonGroup
      aria-label="Show"
      selectionMode="single"
      disallowEmptySelection
      selectedKeys={[value]}
      onSelectionChange={(keys) => onChange(keys.has("diagram") ? "diagram" : "document")}
      className="flex shrink-0 gap-0.5"
    >
      {(["diagram", "document"] as const).map((id) => (
        <ToggleButton
          key={id}
          id={id}
          className="h-8 rounded-control px-2.5 text-sm font-medium text-muted hover:bg-hover data-selected:bg-cyan-tint data-selected:text-cyan pointer-coarse:h-10"
        >
          {id === "diagram" ? "Diagram" : "Document"}
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  );
}

function SourceMenu({
  view,
  language,
  onDefinition,
  onReveal,
  onPicture,
  onDiagram,
  onFormat,
}: {
  view: EditorView;
  language: Language | null;
  onDefinition: (offset: number) => void;
  onReveal: () => void;
  onPicture: () => void;
  onDiagram: () => void;
  onFormat: () => void;
}) {
  const { selection, readOnly } = view.state;
  const marked = selection.ranges.some((r) => !r.empty);
  const copy = async (cut: boolean) => {
    const { state } = view;
    const text = state.selection.ranges
      .filter((r) => !r.empty)
      .map((r) => state.sliceDoc(r.from, r.to))
      .join("\n");
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      return toast(`The browser did not allow it. Press Ctrl+${cut ? "X" : "C"} instead.`, "error");
    }
    // Someone else may have typed in the meantime, and then this is not what was copied.
    if (cut && view.state.doc === state.doc)
      view.dispatch(state.replaceSelection(""), { userEvent: "delete.cut" });
    view.focus();
  };
  const paste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text)
        view.dispatch(view.state.replaceSelection(text), {
          userEvent: "input.paste",
          scrollIntoView: true,
        });
      else toast("There is no text to paste. Press Ctrl+V to paste a picture.");
    } catch {
      toast("The browser did not allow it. Press Ctrl+V instead.", "error");
    }
    view.focus();
  };
  return (
    <>
      {!readOnly && (
        <Item icon={<Scissors />} hint="Ctrl+X" isDisabled={!marked} onAction={() => copy(true)}>
          Cut
        </Item>
      )}
      <Item icon={<Copy />} hint="Ctrl+C" isDisabled={!marked} onAction={() => copy(false)}>
        Copy
      </Item>
      {!readOnly && (
        <Item icon={<ClipboardPaste />} hint="Ctrl+V" onAction={paste}>
          Paste
        </Item>
      )}
      {language && <MenuLine />}
      {language && !readOnly && marked && (
        <>
          <Item
            icon={<Bold />}
            hint="Ctrl+B"
            onAction={() => void wrap(view, ...MARKS[language].bold)}
          >
            Bold
          </Item>
          <Item
            icon={<Italic />}
            hint="Ctrl+I"
            onAction={() => void wrap(view, ...MARKS[language].italic)}
          >
            Italic
          </Item>
          <Item icon={<Sigma />} onAction={() => void wrap(view, ...MARKS[language].math)}>
            Equation
          </Item>
        </>
      )}
      {language && !readOnly && !marked && (
        <>
          <Item icon={<ImagePlus />} onAction={onPicture}>
            Insert picture
          </Item>
          <Item icon={<Shapes />} onAction={onDiagram}>
            Insert diagram
          </Item>
        </>
      )}
      {language && !readOnly && <MenuLine />}
      {language && (
        <>
          <Item
            icon={<CornerDownRight />}
            hint="F12"
            onAction={() => onDefinition(selection.main.head)}
          >
            Go to definition
          </Item>
          <Item icon={<Eye />} hint="Ctrl+J" onAction={onReveal}>
            Show in the preview
          </Item>
        </>
      )}
      {language && !readOnly && (
        <Item icon={<AlignLeft />} hint="Shift+Alt+F" onAction={onFormat}>
          Tidy up the source
        </Item>
      )}
    </>
  );
}

/** Characters that take several taps on a phone keyboard. */
const SYMBOLS = [
  "#",
  "=",
  "$",
  "*",
  "_",
  "-",
  "+",
  "/",
  "(",
  "[",
  "{",
  '"',
  "@",
  "<",
  "\\",
  ":",
  "&",
  "^",
];
const LATEX_SYMBOLS = [
  "\\",
  "{",
  "$",
  "_",
  "^",
  "&",
  "[",
  "(",
  "%",
  "=",
  "-",
  "+",
  "/",
  "~",
  "*",
  ":",
  "|",
];
const DIAGRAM_SYMBOLS = [
  "-",
  ">",
  ":",
  "{",
  "[",
  "(",
  '"',
  "|",
  ";",
  "=",
  ",",
  "<",
  ".",
  "_",
  "#",
  "%",
];
const PAIRS: Record<string, string> = {
  $: "$",
  "*": "*",
  _: "_",
  "(": ")",
  "[": "]",
  "{": "}",
  '"': '"',
  "<": ">",
};
function SymbolBar({
  view,
  history,
  symbols,
}: {
  view: { current: EditorView | null };
  history: UndoManager | undefined;
  symbols: string[];
}) {
  // The keyboard would close if a tap here took the focus.
  const press = (run: (v: EditorView) => void) => ({
    onPointerDown: (e: ReactPointerEvent) => e.preventDefault(),
    onClick: () => view.current && run(view.current),
  });
  const key =
    "grid h-11 min-w-11 shrink-0 place-items-center rounded-control font-mono text-lg active:bg-hover";
  return (
    <div
      role="toolbar"
      aria-label="Symbols"
      className="flex shrink-0 overflow-x-auto border-t border-line px-1 [scrollbar-width:none]"
    >
      <button type="button" aria-label="Undo" className={key} {...press(() => history?.undo())}>
        <Undo2 className="size-5" />
      </button>
      <button type="button" aria-label="Redo" className={key} {...press(() => history?.redo())}>
        <Redo2 className="size-5" />
      </button>
      {symbols.map((s) => (
        <button
          key={s}
          type="button"
          className={key}
          {...press((v) => {
            // Diagrams are full of arrows, and these pairs belong to Typst.
            const close = symbols === SYMBOLS || !"_<*".includes(s) ? PAIRS[s] : undefined;
            if (close) wrap(v, s, close);
            else insertText(v, s);
          })}
        >
          {s}
        </button>
      ))}
    </div>
  );
}

function Split({
  value,
  onChange,
  left,
  right,
}: {
  value: number;
  onChange: (v: number) => void;
  left: ReactNode;
  right: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const set = (v: number) => {
    const next = Math.min(80, Math.max(20, v));
    onChange(next);
    splitStore.set(String(Math.round(next)));
  };
  return (
    <div ref={box} className="flex min-w-0 flex-1">
      <div style={{ width: `${value}%` }} className="min-w-0">
        {left}
      </div>
      <div
        role="separator"
        aria-label="Width of the source"
        aria-orientation="vertical"
        aria-valuenow={Math.round(value)}
        aria-valuemin={20}
        aria-valuemax={80}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") set(value - 2);
          if (e.key === "ArrowRight") set(value + 2);
        }}
        onDoubleClick={() => set(50)}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          setDragging(true);
        }}
        onPointerMove={(e) => {
          const r = box.current?.getBoundingClientRect();
          if (dragging && r) set(((e.clientX - r.left) / r.width) * 100);
        }}
        onPointerUp={() => setDragging(false)}
        onPointerCancel={() => setDragging(false)}
        className={cx(
          "relative w-px shrink-0 cursor-col-resize touch-none bg-line after:absolute after:inset-y-0 after:-left-1.5 after:z-10 after:w-3 hover:bg-cyan",
          dragging && "bg-cyan",
        )}
      />
      {/* The preview is a frame and would swallow the pointer while dragging. */}
      <div className={cx("min-w-0 flex-1", dragging && "pointer-events-none")}>{right}</div>
    </div>
  );
}

function BlobView({
  project,
  file,
  readOnly,
  onEdit,
  onDownload,
}: {
  project: string;
  file: FileEntry;
  readOnly: boolean;
  onEdit: () => void;
  onDownload: () => void;
}) {
  const image = isImagePath(file.path);
  const size = file.size ?? 0;
  return (
    <div className="flex h-full flex-col items-center justify-center gap-5 overflow-auto bg-table p-6">
      {image ? (
        <img
          src={blobUrl(project, file)}
          alt={baseName(file.path)}
          className="max-h-[70%] max-w-full bg-white object-contain p-2"
        />
      ) : (
        <p className="max-w-sm text-center text-muted">
          {isFontPath(file.path)
            ? "This font can be used in the document: set it by its family name."
            : "This file cannot be shown here."}
        </p>
      )}
      <div className="flex gap-2">
        {isDiagramPath(file.path) && !readOnly && (
          <Button look="primary" onPress={onEdit}>
            <Shapes /> Edit diagram
          </Button>
        )}
        <Button onPress={onDownload}>
          <Download /> Download (
          {size > 1e6 ? `${(size / 1e6).toFixed(1)} MB` : `${Math.ceil(size / 1e3)} kB`})
        </Button>
      </div>
    </div>
  );
}

function ExportMenu({ id, compact }: { id: string; compact: boolean }) {
  const [busy, setBusy] = useState(false);
  const run = (format: string) => {
    setBusy(true);
    download(`/projects/${id}/export?format=${format}`)
      .then((name) => toast(`Saved as ${name}`))
      .catch((e) => toast(messageOf(e), "error"))
      .finally(() => setBusy(false));
  };
  return (
    <MenuTrigger>
      {compact ? (
        <IconButton label="Export" isDisabled={busy}>
          <Download />
        </IconButton>
      ) : (
        <Button look="primary" isDisabled={busy}>
          <Download /> {busy ? "Exporting…" : "Export"}
        </Button>
      )}
      <MenuList label="Export">
        <Item icon={<FileText />} onAction={() => run("pdf")}>
          PDF
        </Item>
        <Item
          icon={<Eye />}
          onAction={() => window.open(`/api/projects/${id}/export?format=pdf&inline`, "_blank")}
        >
          Open PDF in a new tab
        </Item>
        <Item icon={<Images />} onAction={() => run("png")}>
          PNG pictures
        </Item>
        <Item icon={<Images />} onAction={() => run("svg")}>
          SVG pictures
        </Item>
        <Item icon={<FileArchive />} onAction={() => run("zip")}>
          All files (ZIP)
        </Item>
      </MenuList>
    </MenuTrigger>
  );
}

function MoreMenu({ id, compact, onShare }: { id: string; compact: boolean; onShare: () => void }) {
  const theme = useTheme();
  const navigate = useNavigate();
  const themeKeys = useMemo(() => [theme], [theme]);
  return (
    <MenuTrigger>
      <IconButton label="More">
        <MoreHorizontal />
      </IconButton>
      <MenuList label="More">
        {compact ? (
          <Item icon={<UserPlus />} onAction={onShare}>
            Share
          </Item>
        ) : null}
        {compact ? (
          <Item
            icon={<HistoryIcon />}
            onAction={() => void navigate({ to: "/p/$id/history", params: { id }, search: {} })}
          >
            History
          </Item>
        ) : null}
        <Item
          icon={<RotateCw />}
          onAction={() =>
            void api.post(`/projects/${id}/restart`).catch((e) => toast(messageOf(e), "error"))
          }
        >
          Restart preview
        </Item>
        <Separator className="my-1 h-px bg-line" />
        <MenuSection
          aria-label="Appearance"
          selectionMode="single"
          disallowEmptySelection
          selectedKeys={themeKeys}
          onSelectionChange={(k) => setTheme([...k][0] as Theme)}
        >
          <Item id="system">Theme of the device</Item>
          <Item id="light">Light theme</Item>
          <Item id="dark">Dark theme</Item>
        </MenuSection>
        <Separator className="my-1 h-px bg-line" />
        <SettingsSection />
      </MenuList>
    </MenuTrigger>
  );
}

function RenameDialog({ id, name, onClose }: { id: string; name: string; onClose: () => void }) {
  const [value, setValue] = useState(name);
  const [error, setError] = useState<string | null>(null);
  return (
    <Sheet title="Rename document" isOpen onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          api
            .patch(`/projects/${id}`, { name: value })
            .then(onClose, (err) => setError(messageOf(err)));
        }}
      >
        <Field
          label="Name"
          value={value}
          onChange={setValue}
          autoFocus
          error={error}
          hint="Exports are named after the title set in the document. Without one, this name is used."
        />
        <Button type="submit" look="primary" isDisabled={!value.trim()}>
          Save
        </Button>
      </form>
    </Sheet>
  );
}

/** `unsaved`: the files whose last changes did not make it. */
function Closed({
  reason,
  opened,
  unsaved,
  download,
}: {
  reason: string;
  /** Whether it could be opened in the first place. */
  opened: boolean;
  unsaved: FileEntry[];
  download: (f: FileEntry) => void;
}) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-6">
      <Register state="error" className="size-10" />
      <h1 className="text-2xl font-extrabold tracking-[-0.02em]">
        {opened ? "This document was closed" : "This document can't be opened"}
      </h1>
      <p className="text-muted">{reason}</p>
      {unsaved.length > 0 && (
        <div
          role="alert"
          className="flex flex-col items-start gap-3 bg-yellow-tint p-4 text-yellow"
        >
          <p>Your last changes were not saved. Download your copy before you go on.</p>
          {unsaved.map((f) => (
            <Button key={f.id} onPress={() => download(f)}>
              Download {f.path}
            </Button>
          ))}
        </div>
      )}
      <div className="flex gap-2">
        <Button look="primary" onPress={() => window.location.reload()}>
          {opened ? "Open it again" : "Try again"}
        </Button>
        <Link
          to="/"
          search={{}}
          className="inline-flex h-9 items-center rounded-control border border-line bg-raised px-3.5 text-sm font-medium hover:bg-hover pointer-coarse:h-11"
        >
          All documents
        </Link>
      </div>
    </main>
  );
}
