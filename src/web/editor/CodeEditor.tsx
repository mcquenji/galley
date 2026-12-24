import {
  acceptCompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
} from "@codemirror/autocomplete";
import { defaultKeymap, indentWithTab } from "@codemirror/commands";
import {
  bracketMatching,
  foldKeymap,
  indentOnInput,
  indentUnit,
  syntaxTree,
} from "@codemirror/language";
import { type Diagnostic as CmDiagnostic, lintKeymap, setDiagnostics } from "@codemirror/lint";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { EditorSelection, EditorState, Prec, type Range, type Text } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import { useEffect, useRef } from "react";
import { yCollab, yUndoManagerKeymap } from "y-codemirror.next";
import * as Y from "yjs";
import { diagramSource } from "../../shared/diagrams";
import {
  extension,
  type FileEntry,
  isDiagramPath,
  type Language,
  languageOf,
} from "../../shared/doc";
import { referencesIn } from "../../shared/latex";
import type { Diagnostic } from "../../shared/protocol";
import { diagramLanguage } from "../diagram/language";
import { findFigures, mentionsPackage } from "../figure/figure";
import { canDraw } from "../figure/new";
import type { Session } from "../lib/session";
import { dragged } from "./dragged";
import { type Asset, type Insertion, insertion, insertionBelow } from "./insert";
import { type LatexInsertion, latexInsertion, latexInsertionBelow } from "./insert-latex";
import { languageServer, typstSyntax } from "./language";
import { latexSyntax } from "./latex-language";
import { latexProject, projectOf } from "./latex-project";

export interface CodeEditorProps {
  session: Session;
  file: FileEntry;
  readOnly: boolean;
  diagnostics: Diagnostic[];
  onView: (view: EditorView | null) => void;
  /** The user put the cursor somewhere by pointing at it. */
  onPoint: () => void;
  onReveal: () => void;
  /** A right click, with the cursor already where it was. */
  onMenu: (e: MouseEvent) => void;
  onSave: () => void;
  onFormat: () => void;
  onDefinition: (offset: number) => void;
  /** Uploads files, for this one to use. */
  onFiles: (files: File[]) => Promise<Asset[]>;
  /** A file of the project, for this one to use. */
  assetAt: (path: string) => Asset | null;
  onDiagram: (path: string) => void;
  /** Whether an included file holds a figure that can be drawn. */
  holdsFigure: (path: string) => boolean;
  /** What a picture in a LaTeX document is made from, if that can be edited. */
  madeFrom: (path: string) => "diagram" | "figure" | null;
  /** Opens a figure: the one at a place in this file, or the one in another file. */
  onFigure: (where: number | string) => void;
}

/** Where the user was in each file, while the project is open. */
const places = new Map<string, { anchor: number; top: number }>();

export function CodeEditor(props: CodeEditorProps) {
  const { session, file, readOnly, diagnostics } = props;
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const live = useRef(props);
  live.current = props;
  const text = session.text(file.id);
  const language = languageOf(file.path);
  const typst = language === "typst";
  const latex = language === "latex" || ["sty", "cls", "ltx"].includes(extension(file.path));
  const diagram = diagramSource(file.path)?.id;

  useEffect(() => {
    if (!host.current || !text) return;
    const place = places.get(file.id);
    const doc = text.toString();
    const v = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc,
        selection: { anchor: Math.min(place?.anchor ?? 0, doc.length) },
        extensions: [
          Prec.high(
            keymap.of([
              // The browser would offer to save the page. Galley saves by itself.
              { key: "Mod-s", run: () => did(live.current.onSave()), preventDefault: true },
              { key: "Mod-j", run: () => did(live.current.onReveal()) },
              { key: "Shift-Alt-f", run: () => did(live.current.onFormat()) },
              {
                key: "F12",
                run: (e) => did(live.current.onDefinition(e.state.selection.main.head)),
              },
              { key: "Tab", run: acceptCompletion },
              ...(language
                ? [
                    { key: "Mod-b", run: (e: EditorView) => wrap(e, ...MARKS[language].bold) },
                    { key: "Mod-i", run: (e: EditorView) => wrap(e, ...MARKS[language].italic) },
                  ]
                : []),
            ]),
          ),
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightActiveLine(),
          highlightSpecialChars(),
          highlightSelectionMatches(),
          drawSelection(),
          dropCursor(),
          EditorState.allowMultipleSelections.of(true),
          EditorState.readOnly.of(readOnly),
          indentUnit.of("  "),
          indentOnInput(),
          bracketMatching(),
          closeBrackets(),
          search({ top: true }),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ "aria-label": `Source of ${file.path}` }),
          keymap.of([
            ...yUndoManagerKeymap,
            ...closeBracketsKeymap,
            ...completionKeymap,
            ...searchKeymap,
            ...foldKeymap,
            ...lintKeymap,
            ...defaultKeymap,
            indentWithTab,
          ]),
          typst ? [typstSyntax(), languageServer(session, file.id)] : [],
          latex ? [latexSyntax(), languageServer(session, file.id, "latex")] : [],
          language === "latex" ? latexProject.of(projectOf(session, file.id)) : [],
          diagram ? diagramLanguage(diagram) : [],
          readOnly
            ? []
            : diagramButtons({
                diagram: (path) => live.current.onDiagram(path),
                figure: (where) => live.current.onFigure(where),
                holdsFigure: (path) => live.current.holdsFigure(path),
                madeFrom: language === "latex" ? (path) => live.current.madeFrom(path) : undefined,
              }),
          yCollab(text, session.awareness, { undoManager: session.undoManager(file.id) ?? false }),
          EditorView.domEventHandlers({
            mousedown(e, view) {
              if (e.button !== 0 || !(e.ctrlKey || e.metaKey) || e.altKey) return false;
              const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
              if (pos === null) return false;
              live.current.onDefinition(pos);
              return true;
            },
            contextmenu(e, view) {
              // A finger that rests on the text marks it, and brings its own menu.
              const touch = "pointerType" in e && e.pointerType === "touch";
              if (touch || !window.matchMedia("(pointer: fine)").matches) return false;
              const at = view.posAtCoords({ x: e.clientX, y: e.clientY });
              const { ranges } = view.state.selection;
              if (at !== null && !ranges.some((r) => r.from <= at && at <= r.to))
                view.dispatch({ selection: { anchor: at } });
              live.current.onMenu(e);
              return e.defaultPrevented;
            },
            paste(e, view) {
              const files = [...(e.clipboardData?.files ?? [])];
              // Text copied from an office app brings a picture of itself along.
              if (!files.length || e.clipboardData?.getData("text/plain")) return false;
              void insertFiles(view, files, view.state.selection.main.head);
              return true;
            },
            dragover(e) {
              const path = dragged.get();
              if (!path || !e.dataTransfer) return false;
              e.preventDefault();
              const fits = language && !readOnly && live.current.assetAt(path);
              e.dataTransfer.dropEffect = fits ? "copy" : "none";
              return false;
            },
            drop(e, view) {
              const path = dragged.get();
              const files = [...(e.dataTransfer?.files ?? [])];
              if (!path && !files.length) return false;
              e.preventDefault();
              const at = view.posAtCoords({ x: e.clientX, y: e.clientY }, false);
              if (!path) void insertFiles(view, files, at);
              else if (language) {
                const asset = live.current.assetAt(path);
                insertAssets(view, { from: at, to: at }, asset ? [asset] : []);
              }
              return true;
            },
          }),
          EditorView.updateListener.of((u) => {
            if (u.selectionSet || u.docChanged)
              places.set(file.id, {
                anchor: u.state.selection.main.head,
                top: places.get(file.id)?.top ?? 0,
              });
            if (u.transactions.some((tr) => tr.isUserEvent("select.pointer")))
              live.current.onPoint();
          }),
        ],
      }),
    });
    const insertFiles = async (view: EditorView, files: File[], at: number) => {
      if (live.current.readOnly) return;
      // The place moves along when someone types above it during the upload.
      const mark = Y.createRelativePositionFromTypeIndex(text, at);
      const assets = await live.current.onFiles(files);
      if (!language || !view.dom.isConnected) return;
      const pos =
        Y.createAbsolutePositionFromRelativePosition(mark, session.doc)?.index ??
        view.state.doc.length;
      insertAssets(view, { from: pos, to: pos }, assets);
    };
    view.current = v;
    live.current.onView(v);
    const top = place?.top;
    if (top) requestAnimationFrame(() => (v.scrollDOM.scrollTop = top));
    const remember = () =>
      places.set(file.id, {
        anchor: v.state.selection.main.head,
        top: v.scrollDOM.scrollTop,
      });
    v.scrollDOM.addEventListener("scroll", remember, { passive: true });
    if (window.matchMedia("(pointer: fine)").matches) v.focus();
    return () => {
      live.current.onView(null);
      view.current = null;
      v.destroy();
    };
  }, [session, text, file.id, file.path, language, typst, latex, diagram, readOnly]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new editor needs its marks again
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    v.dispatch(
      setDiagnostics(
        v.state,
        diagnostics.map((d) => toCm(v.state.doc, d)),
      ),
    );
  }, [diagnostics, file.id, text, readOnly]);

  return <div ref={host} className="h-full min-h-0 overflow-hidden" />;
}

export function offsetAt(doc: Text, p: { line: number; character: number }) {
  if (p.line >= doc.lines) return doc.length;
  const line = doc.line(p.line + 1);
  return Math.min(line.to, line.from + p.character);
}
function toCm(doc: Text, d: Diagnostic): CmDiagnostic {
  const from = offsetAt(doc, d.from);
  return {
    from,
    to: Math.max(from, offsetAt(doc, d.to)),
    severity: d.severity,
    message: d.message,
  };
}

/** What stands around marked text. */
export const MARKS: Record<Language, Record<"bold" | "italic" | "math", [string, string]>> = {
  typst: { bold: ["*", "*"], italic: ["_", "_"], math: ["$", "$"] },
  latex: { bold: ["\\textbf{", "}"], italic: ["\\emph{", "}"], math: ["$", "$"] },
};

/** Puts markers around the selection, or takes them away again. */
export function wrap(view: EditorView, open: string, close = open) {
  if (view.state.readOnly) return false;
  view.dispatch(
    view.state.changeByRange((r) => {
      const { state } = view;
      const outer =
        state.sliceDoc(r.from - open.length, r.from) === open &&
        state.sliceDoc(r.to, r.to + close.length) === close;
      if (outer)
        return {
          changes: [
            { from: r.from - open.length, to: r.from },
            { from: r.to, to: r.to + close.length },
          ],
          range: EditorSelection.range(r.from - open.length, r.to - open.length),
        };
      return {
        changes: [
          { from: r.from, insert: open },
          { from: r.to, insert: close },
        ],
        range: EditorSelection.range(r.from + open.length, r.to + open.length),
      };
    }),
    { userEvent: "input", scrollIntoView: true },
  );
  view.focus();
  return true;
}

/** Starts the selected lines with a marker, or takes it away again. */
export function prefixLines(view: EditorView, marker: string) {
  const { state } = view;
  if (state.readOnly) return;
  const { from, to } = state.selection.main;
  const first = state.doc.lineAt(from).number;
  const last = state.doc.lineAt(to).number;
  const lines = Array.from({ length: last - first + 1 }, (_, i) => state.doc.line(first + i));
  const on = lines.every((l) => l.text.startsWith(marker));
  view.dispatch({
    changes: lines.map((l) =>
      on ? { from: l.from, to: l.from + marker.length } : { from: l.from, insert: marker },
    ),
    userEvent: "input",
  });
  view.focus();
}

/** Puts files of the project into the document, instead of the selection if no place is given. */
export function insertAssets(
  view: EditorView,
  at: { from: number; to: number } = view.state.selection.main,
  assets: Asset[],
) {
  const project = view.state.facet(latexProject);
  put(
    view,
    project
      ? latexInsertion(view.state, at, assets, project.packages())
      : insertion(view.state, at, assets),
  );
  view.focus();
}

/** The same, below what is written at a place. */
export function insertAssetsBelow(view: EditorView, at: number, assets: Asset[]) {
  const project = view.state.facet(latexProject);
  put(
    view,
    project
      ? latexInsertionBelow(view.state, at, assets, project.packages())
      : insertionBelow(view.state, at, assets),
  );
}

function put(view: EditorView, what: Insertion | LatexInsertion | null) {
  if (!what) return;
  if (!("spec" in what)) return view.dispatch(what);
  view.dispatch(what.spec);
  view.state.facet(latexProject)?.add(what);
}

export function insertText(view: EditorView, text: string, cursor = text.length) {
  if (view.state.readOnly) return;
  const { from, to } = view.state.selection.main;
  view.dispatch({
    changes: { from, to, insert: text },
    selection: { anchor: from + cursor },
    userEvent: "input",
    scrollIntoView: true,
  });
  view.focus();
}

// ── "Edit" next to every diagram ─────────────────────────────────────────

interface Openers {
  diagram: (path: string) => void;
  figure: (where: number | string) => void;
  holdsFigure: (path: string) => boolean;
  /** Only in LaTeX. */
  madeFrom: CodeEditorProps["madeFrom"] | undefined;
}

class EditButton extends WidgetType {
  constructor(
    readonly label: string,
    /** Null for a figure that is written right here. */
    readonly path: string | null,
    readonly open: (at: number) => void,
  ) {
    super();
  }
  override eq(o: EditButton) {
    return o.path === this.path && o.label === this.label;
  }
  toDOM(view: EditorView) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "cm-diagram-button";
    b.textContent = this.label;
    b.onclick = () => this.open(view.posAtDOM(b));
    return b;
  }
  override ignoreEvent() {
    return true;
  }
}
function diagramButtons(on: Openers) {
  const find = (view: EditorView) => {
    const { state } = view;
    const marks: Range<Decoration>[] = [];
    const add = (at: number, button: EditButton) =>
      marks.push(Decoration.widget({ widget: button, side: 1 }).range(at));
    if (on.madeFrom) {
      for (const { command, path, to } of referencesIn(state.doc.toString())) {
        const kind = command === "includegraphics" ? on.madeFrom(path) : null;
        if (kind) add(to + 1, new EditButton(`Edit ${kind}`, path, () => on[kind](path)));
      }
      return Decoration.set(marks, true);
    }
    for (const { from, to } of view.visibleRanges)
      for (const m of state.sliceDoc(from, to).matchAll(/(\binclude\s*)?"([^"\n]+\.[^"\n]+)"/g)) {
        const path = m[2] ?? "";
        const at = from + m.index + m[0].length;
        if (isDiagramPath(path) || diagramSource(path))
          add(at, new EditButton("Edit diagram", path, () => on.diagram(path)));
        else if (m[1] && on.holdsFigure(path))
          add(at, new EditButton("Edit figure", path, () => on.figure(path)));
      }
    if (mentionsPackage(state.doc.toString()))
      for (const f of findFigures(syntaxTree(state), (n) => state.sliceDoc(n.from, n.to)))
        if (canDraw(f.source.pkg))
          add(
            // Behind the call's first line, so it does not push the arguments around.
            Math.min(f.to, state.doc.lineAt(f.from).to),
            new EditButton("Edit figure", null, (at) => on.figure(at)),
          );
    return Decoration.set(marks, true);
  };
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = find(view);
      }
      update(u: ViewUpdate) {
        if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state))
          this.decorations = find(u.view);
      }
    },
    { decorations: (p) => p.decorations },
  );
}

/** Tells CodeMirror that a key was handled. */
const did = (_: unknown) => true;
