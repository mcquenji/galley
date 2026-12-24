import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Check, FileArchive } from "lucide-react";
import { type DragEvent, useRef, useState } from "react";
import { api, libraryQuery, messageOf } from "../lib/api";
import type { Found } from "../lib/archives";
import { Button, cx, Notice, Register, Sheet } from "../ui/controls";
import { refreshLibrary } from "./Library";

interface Row extends Found {
  key: number;
  wanted: boolean;
  /** The new project, once it is there. */
  id: string | null;
  error: string | null;
}
let keys = 0;

/** Takes over projects from the archives that typst.app and Overleaf hand out. */
export function ImportTypst({
  folderId,
  folderName,
  onClose,
}: {
  folderId: string | null;
  folderName: string | null;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const latex = useQuery(libraryQuery).data?.latex;
  const input = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState<"reading" | "importing" | null>(null);
  const [current, setCurrent] = useState<number | null>(null);
  const [over, setOver] = useState(false);
  const change = (key: number, to: Partial<Row>) =>
    setRows((all) => all.map((r) => (r.key === key ? { ...r, ...to } : r)));

  const add = async (files: File[]) => {
    if (!files.length || busy) return;
    setBusy("reading");
    setProblems([]);
    const { readProjects } = await import("../lib/archives");
    for (const f of files) {
      try {
        const found = readProjects(f.name, new Uint8Array(await f.arrayBuffer()));
        if (!found.length)
          throw new Error(
            latex
              ? "There are no Typst or LaTeX documents in this archive."
              : "There are no Typst files in this archive.",
          );
        setRows((all) => [
          ...all,
          ...found.map((p) => ({ ...p, key: keys++, wanted: true, id: null, error: null })),
        ]);
      } catch (e) {
        setProblems((all) => [...all, `${f.name}: ${messageOf(e)}`]);
      }
    }
    setBusy(null);
  };
  const left = rows.filter((r) => r.wanted && !r.id);
  const done = rows.filter((r) => r.id);
  const run = async () => {
    setBusy("importing");
    const { pack } = await import("../lib/archives");
    let made: string | null = null;
    for (const r of left) {
      setCurrent(r.key);
      change(r.key, { error: null });
      try {
        const q = new URLSearchParams({ name: r.name.trim() || "Imported project" });
        if (folderId) q.set("folder", folderId);
        if (r.main) q.set("main", r.main);
        const { id } = await api.post<{ id: string }>(`/import?${q}`, pack(r.files));
        change(r.key, { id });
        made = id;
      } catch (e) {
        change(r.key, { error: messageOf(e) });
      }
    }
    setCurrent(null);
    setBusy(null);
    await refreshLibrary();
    // With a single document, there is no list to come back to.
    if (made && rows.length === 1) await navigate({ to: "/p/$id", params: { id: made } });
  };
  const drop = {
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      setOver(true);
    },
    onDragLeave: () => setOver(false),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      setOver(false);
      void add([...e.dataTransfer.files]);
    },
  };

  return (
    <Sheet
      title={latex ? "Import from typst.app or Overleaf" : "Import from typst.app"}
      isOpen
      onClose={() => !busy && onClose()}
      size="md"
    >
      <div className="flex flex-col gap-5">
        {!rows.length && (
          <ol className="flex list-decimal flex-col gap-2.5 pl-5 text-sm marker:font-bold marker:text-cyan">
            <li className="pl-1">
              Open a project on{" "}
              <a
                href="https://typst.app"
                target="_blank"
                rel="noreferrer"
                className="font-medium text-cyan underline underline-offset-2"
              >
                typst.app
              </a>{" "}
              and choose <strong>File › Backup project</strong>. Repeat this for each project you
              want to bring along. For all of them at once, choose <strong>Download my data</strong>{" "}
              in your account settings there.
            </li>
            {latex && (
              <li className="pl-1">
                On{" "}
                <a
                  href="https://www.overleaf.com/project"
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-cyan underline underline-offset-2"
                >
                  Overleaf
                </a>
                , mark the projects in your list and choose <strong>Download</strong>. You get one
                ZIP file for all of them.
              </li>
            )}
            <li className="pl-1">Add the ZIP files here. You can add several together.</li>
          </ol>
        )}
        <div
          {...drop}
          className={cx(
            "flex flex-col items-center justify-center gap-3 rounded-panel border border-dashed text-center",
            rows.length ? "p-3" : "p-8",
            over ? "border-cyan bg-cyan-tint" : "border-muted/50",
          )}
        >
          {busy === "reading" ? (
            <Register state="working" className="size-9" />
          ) : (
            <Button isDisabled={busy !== null} onPress={() => input.current?.click()}>
              <FileArchive /> {rows.length ? "Add more ZIP files" : "Choose ZIP files"}
            </Button>
          )}
          {!rows.length && (
            <p className="text-sm text-muted pointer-coarse:hidden">or drop them here</p>
          )}
        </div>
        <input
          ref={input}
          type="file"
          multiple
          accept=".zip,application/zip"
          aria-label="ZIP files"
          hidden
          onChange={(e) => {
            void add([...(e.target.files ?? [])]);
            e.target.value = "";
          }}
        />
        {problems.length > 0 && <Notice>{problems.join("\n")}</Notice>}
        {rows.length > 0 && (
          <ul className="flex flex-col divide-y divide-line border-y border-line">
            {rows.map((r) => (
              <ProjectRow
                key={r.key}
                row={r}
                working={current === r.key}
                disabled={busy === "importing"}
                onChange={(to) => change(r.key, to)}
                onOpen={(id) => void navigate({ to: "/p/$id", params: { id } })}
              />
            ))}
          </ul>
        )}
        {done.length > 0 && (
          <p className="text-sm text-muted">
            These archives do not contain the fonts that typst.app provides. If a document reports
            an unknown font, add the font file to its project.
          </p>
        )}
        {rows.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {left.length > 0 || !done.length ? (
              <Button
                look="primary"
                isDisabled={busy !== null || !left.length}
                onPress={() => void run()}
              >
                {busy === "importing"
                  ? "Importing…"
                  : `Import ${left.length} ${left.length === 1 ? "project" : "projects"}`}
              </Button>
            ) : (
              <Button look="primary" onPress={onClose}>
                Done
              </Button>
            )}
            <p role="status" className="text-sm text-muted">
              {done.length
                ? `Imported ${done.length} of ${done.length + left.length}`
                : folderName
                  ? `They go into "${folderName}".`
                  : ""}
            </p>
          </div>
        )}
      </div>
    </Sheet>
  );
}

function ProjectRow({
  row,
  working,
  disabled,
  onChange,
  onOpen,
}: {
  row: Row;
  working: boolean;
  disabled: boolean;
  onChange: (to: Partial<Row>) => void;
  onOpen: (id: string) => void;
}) {
  const count = Object.keys(row.files).length;
  const field =
    "h-9 min-w-0 rounded-control border border-line bg-raised px-2.5 text-base outline-offset-0 disabled:opacity-60 pointer-coarse:h-11 sm:text-sm";
  return (
    <li className="flex flex-col gap-2 py-3">
      <div className="flex items-center gap-3">
        {row.id ? (
          <Check aria-label="Imported" className="size-[18px] shrink-0 text-cyan" />
        ) : working ? (
          <Register state="working" className="size-[18px] shrink-0" />
        ) : (
          <input
            type="checkbox"
            checked={row.wanted}
            disabled={disabled}
            onChange={(e) => onChange({ wanted: e.target.checked })}
            aria-label={`Import ${row.name}`}
            className="size-[18px] shrink-0 accent-cyan"
          />
        )}
        {row.id ? (
          <span className="min-w-0 flex-1 truncate text-sm font-semibold">{row.name}</span>
        ) : (
          <input
            value={row.name}
            disabled={disabled || !row.wanted}
            onChange={(e) => onChange({ name: e.target.value })}
            aria-label="Name"
            className={cx(field, "flex-1")}
          />
        )}
        {row.id ? (
          <Button look="quiet" onPress={() => row.id && onOpen(row.id)}>
            Open
          </Button>
        ) : (
          <span className="shrink-0 text-sm text-muted tabular-nums">
            {count} {count === 1 ? "file" : "files"}
          </span>
        )}
      </div>
      {!row.id && row.wanted && row.choices.length > 0 && (
        <label className="flex items-center gap-2.5 pl-[30px] text-sm">
          <span className="shrink-0 text-muted">Main file</span>
          <select
            value={row.main ?? ""}
            disabled={disabled}
            onChange={(e) => onChange({ main: e.target.value })}
            className={cx(field, "flex-1")}
          >
            {row.choices.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
      )}
      {row.error && (
        <p role="alert" className="pl-[30px] text-sm text-magenta">
          {row.error}
        </p>
      )}
    </li>
  );
}
