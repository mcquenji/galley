import { bracketMatching } from "@codemirror/language";
import { unifiedMergeView } from "@codemirror/merge";
import { EditorState } from "@codemirror/state";
import { EditorView, lineNumbers } from "@codemirror/view";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { ArrowLeft, Bookmark, Bot, Download, Pencil, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { languageOf, type Manifest } from "../../shared/doc";
import type { VersionInfo } from "../../shared/protocol";
import { typstSyntax } from "../editor/language";
import { latexSyntax } from "../editor/latex-language";
import {
  api,
  download,
  messageOf,
  projectQuery,
  queryClient,
  request,
  versionQuery,
  versionsQuery,
} from "../lib/api";
import { dayName, time } from "../lib/format";
import { useMedia } from "../lib/theme";
import { ContextMenu, useContextMenu } from "../ui/context-menu";
import {
  Button,
  cx,
  Field,
  IconButton,
  Item,
  Notice,
  Register,
  Sheet,
  toast,
} from "../ui/controls";

export function HistoryPage() {
  const { id } = useParams({ from: "/app/p/$id/history" });
  const { version: wanted } = useSearch({ from: "/app/p/$id/history" });
  const navigate = useNavigate();
  const wide = useMedia("(min-width: 900px)");
  const project = useQuery(projectQuery(id));
  const versions = useQuery({ ...versionsQuery(id), refetchInterval: 30_000 });
  const [naming, setNaming] = useState<VersionInfo | "new" | null>(null);
  const [confirm, setConfirm] = useState<VersionInfo | null>(null);
  const menu = useContextMenu<VersionInfo>();
  const list = versions.data ?? [];
  const index = list.findIndex((v) => v.id === wanted);
  const selected = index >= 0 ? list[index] : wide ? list[0] : undefined;
  const previous = selected && list[list.indexOf(selected) + 1];
  const canEdit = project.data && project.data.role !== "viewer";
  const days = useMemo(() => {
    const out: [string, VersionInfo[]][] = [];
    for (const v of list) {
      const day = dayName(v.createdAt);
      const last = out.at(-1);
      if (last?.[0] === day) last[1].push(v);
      else out.push([day, [v]]);
    }
    return out;
  }, [list]);
  const restore = useMutation({
    mutationFn: (v: VersionInfo) => api.post(`/projects/${id}/versions/${v.id}/restore`),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["versions", id] });
      toast("Restored. What was there before is in the history too.");
      await navigate({ to: "/p/$id", params: { id } });
    },
    onError: (e) => {
      setConfirm(null);
      toast(messageOf(e), "error");
    },
  });

  const savePdf = (v: VersionInfo) =>
    void download(`/projects/${id}/export?format=pdf&version=${v.id}`)
      .then((name) => toast(`Saved as ${name}`))
      .catch((e) => toast(messageOf(e), "error"));

  const listing = (
    <div className="h-full overflow-y-auto p-3">
      {canEdit && (
        <Button className="mb-4 w-full" onPress={() => setNaming("new")}>
          <Bookmark /> Name the current state
        </Button>
      )}
      {versions.error && <Notice>{messageOf(versions.error)}</Notice>}
      {versions.data && !list.length && (
        <p className="px-2 text-sm text-muted">
          No versions yet. Galley keeps one whenever nobody has typed for a few minutes.
        </p>
      )}
      {days.map(([day, items]) => (
        <section key={day} className="mb-4">
          <h2 className="px-2 pb-1 text-sm font-bold">{day}</h2>
          <ul>
            {items.map((v) => (
              <li key={v.id}>
                <Link
                  to="/p/$id/history"
                  params={{ id }}
                  search={{ version: v.id }}
                  replace={wide}
                  onContextMenu={(e) => menu.open(e, v)}
                  aria-current={v === selected ? "true" : undefined}
                  className={cx(
                    "flex min-h-11 items-start gap-3 rounded-control px-2 py-1.5 text-sm",
                    v === selected ? "bg-cyan-tint" : "hover:bg-hover",
                  )}
                >
                  <span className="w-16 shrink-0 whitespace-nowrap text-muted tabular-nums">
                    {time(v.createdAt)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={cx("block truncate", v.name ? "font-semibold" : "")}>
                      {labelOf(v)}
                    </span>
                    {v.authors.length > 0 && (
                      <span className="block truncate text-muted">{v.authors.join(", ")}</span>
                    )}
                  </span>
                  {v.kind === "agent" && (
                    <Bot aria-label="By an AI app" className="mt-0.5 size-4 text-muted" />
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
  const detail = selected && (
    <section aria-label="Changes" className="flex h-full min-w-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
        <div className="mr-auto min-w-0">
          <h2 className="truncate font-bold">{labelOf(selected)}</h2>
          <p className="text-sm text-muted">
            {dayName(selected.createdAt)}, {time(selected.createdAt)}
          </p>
        </div>
        {canEdit && (
          <IconButton label="Name this version" onPress={() => setNaming(selected)}>
            <Pencil />
          </IconButton>
        )}
        <Button onPress={() => savePdf(selected)}>
          <Download /> PDF
        </Button>
        {canEdit && (
          <Button look="primary" onPress={() => setConfirm(selected)}>
            <RotateCcw /> Restore
          </Button>
        )}
      </div>
      <Changes project={id} version={selected.id} previous={previous?.id ?? null} />
    </section>
  );

  return (
    <div className="flex h-dvh flex-col bg-surface">
      <header className="flex h-13 shrink-0 items-center gap-1 border-b border-line px-2">
        {!wide && selected ? (
          <Link
            to="/p/$id/history"
            params={{ id }}
            search={{}}
            aria-label="Back to all versions"
            className="grid size-11 place-items-center rounded-control text-muted"
          >
            <ArrowLeft className="size-[18px]" />
          </Link>
        ) : (
          <Link
            to="/p/$id"
            params={{ id }}
            aria-label="Back to the document"
            className="grid size-9 place-items-center rounded-control text-muted hover:bg-hover hover:text-ink pointer-coarse:size-11"
          >
            <ArrowLeft className="size-[18px]" />
          </Link>
        )}
        <h1 className="truncate px-2 font-bold">
          {project.data ? `History of ${project.data.name}` : "History"}
        </h1>
      </header>
      {project.error ? (
        <div className="p-6">
          <Notice>{messageOf(project.error)}</Notice>
        </div>
      ) : wide ? (
        <div className="flex min-h-0 flex-1">
          <aside className="w-72 shrink-0 border-r border-line">{listing}</aside>
          <div className="min-w-0 flex-1">{detail}</div>
        </div>
      ) : (
        <div className="min-h-0 flex-1">{detail ?? listing}</div>
      )}
      <ContextMenu menu={menu}>
        {(v) => (
          <>
            {canEdit && (
              <Item icon={<Pencil />} onAction={() => setNaming(v)}>
                Name this version
              </Item>
            )}
            <Item icon={<Download />} onAction={() => savePdf(v)}>
              Download as PDF
            </Item>
            {canEdit && (
              <Item icon={<RotateCcw />} onAction={() => setConfirm(v)}>
                Restore
              </Item>
            )}
          </>
        )}
      </ContextMenu>
      {naming && (
        <NameDialog
          project={id}
          version={naming === "new" ? null : naming}
          onClose={() => setNaming(null)}
        />
      )}
      {confirm && (
        <Sheet title="Restore this version?" isOpen onClose={() => setConfirm(null)}>
          <p className="mb-5 text-muted">
            All files go back to how they were on {dayName(confirm.createdAt)} at{" "}
            {time(confirm.createdAt)}, for everyone. The current state is kept as a version, so you
            can come back to it.
          </p>
          <div className="flex gap-2">
            <Button
              look="primary"
              isDisabled={restore.isPending}
              onPress={() => restore.mutate(confirm)}
            >
              Restore
            </Button>
            <Button onPress={() => setConfirm(null)}>Cancel</Button>
          </div>
        </Sheet>
      )}
    </div>
  );
}

const labelOf = (v: VersionInfo) =>
  v.name ??
  {
    auto: "Edited",
    named: "Named version",
    restore: "Before restoring",
    agent: "Before an AI edit",
  }[v.kind];

function NameDialog({
  project,
  version,
  onClose,
}: {
  project: string;
  version: VersionInfo | null;
  onClose: () => void;
}) {
  const [name, setName] = useState(version?.name ?? "");
  const save = useMutation({
    mutationFn: async () => {
      if (version) await api.patch(`/projects/${project}/versions/${version.id}`, { name });
      else await api.post(`/projects/${project}/versions`, { name });
      await queryClient.invalidateQueries({ queryKey: ["versions", project] });
    },
    onSuccess: onClose,
  });
  return (
    <Sheet
      title={version ? "Name this version" : "Name the current state"}
      isOpen
      onClose={onClose}
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field
          label="Name"
          value={name}
          onChange={setName}
          placeholder="Handed in"
          autoFocus
          error={save.error && messageOf(save.error)}
        />
        <Button
          type="submit"
          look="primary"
          isDisabled={save.isPending || (!version && !name.trim())}
        >
          Save
        </Button>
      </form>
    </Sheet>
  );
}

interface Change {
  path: string;
  kind: "added" | "removed" | "changed";
  before: string | null;
  after: string | null;
  text: boolean;
}

function compare(before: Manifest | null, after: Manifest): Change[] {
  const out: Change[] = [];
  const old = before?.files ?? {};
  for (const [path, f] of Object.entries(after.files)) {
    if (f.kind === "folder") continue;
    const b = old[path];
    if (b?.hash === f.hash && b?.kind === f.kind) continue;
    out.push({
      path,
      kind: b && b.kind !== "folder" ? "changed" : "added",
      before: b?.kind === "text" ? (b.hash ?? null) : null,
      after: f.hash ?? null,
      text: f.kind === "text",
    });
  }
  for (const [path, f] of Object.entries(old))
    if (f.kind !== "folder" && !after.files[path])
      out.push({
        path,
        kind: "removed",
        before: f.hash ?? null,
        after: null,
        text: f.kind === "text",
      });
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

function Changes({
  project,
  version,
  previous,
}: {
  project: string;
  version: string;
  previous: string | null;
}) {
  const now = useQuery(versionQuery(project, version));
  const old = useQuery({
    ...versionQuery(project, previous ?? ""),
    enabled: previous !== null,
  });
  const error = now.error ?? (previous ? old.error : null);
  if (error)
    return (
      <div className="p-4">
        <Notice>{messageOf(error)}</Notice>
      </div>
    );
  if (!now.data || (previous && !old.data))
    return (
      <div className="grid flex-1 place-items-center">
        <Register state="working" className="size-8" />
      </div>
    );
  const changes = compare(old.data?.manifest ?? null, now.data.manifest);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto pb-10">
      {changes.length === 0 && (
        <p className="p-5 text-muted">Nothing changed since the version before.</p>
      )}
      {changes.map((c) => (
        <section key={c.path} className="border-b border-line last:border-0">
          <h3 className="sticky top-0 z-10 flex items-center gap-3 bg-surface px-4 py-2.5 text-sm font-semibold">
            <span className="truncate">{c.path}</span>
            <span
              className={cx("font-normal", c.kind === "removed" ? "text-magenta" : "text-muted")}
            >
              {c.kind === "added" ? "New" : c.kind === "removed" ? "Deleted" : "Changed"}
            </span>
          </h3>
          {c.text ? (
            <Diff project={project} change={c} />
          ) : (
            c.after &&
            /\.(png|jpe?g|gif|webp|svg)$/i.test(c.path) && (
              <img
                alt={c.path}
                src={`/api/projects/${project}/blob/${c.after}?name=${encodeURIComponent(c.path)}`}
                className="mx-4 mb-4 max-h-60 max-w-[calc(100%-2rem)] bg-white p-1"
              />
            )
          )}
        </section>
      ))}
    </div>
  );
}

function Diff({ project, change: c }: { project: string; change: Change }) {
  const host = useRef<HTMLDivElement>(null);
  const texts = useQuery({
    queryKey: ["diff", project, c.before, c.after],
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: async () => {
      const read = async (hash: string | null) =>
        hash ? (await request("GET", `/projects/${project}/blob/${hash}`)).text() : "";
      return Promise.all([read(c.before), read(c.after)]);
    },
  });
  useEffect(() => {
    if (!host.current || !texts.data) return;
    const [before, after] = texts.data;
    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: after,
        extensions: [
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
          EditorView.lineWrapping,
          lineNumbers(),
          bracketMatching(),
          { typst: typstSyntax, latex: latexSyntax, none: () => [] }[
            languageOf(c.path) ?? "none"
          ](),
          EditorView.theme({ ".cm-content": { paddingBlock: "4px" }, "&": { height: "auto" } }),
          unifiedMergeView({
            original: before,
            mergeControls: false,
            highlightChanges: true,
            gutter: false,
            collapseUnchanged: { margin: 3, minSize: 6 },
          }),
        ],
      }),
    });
    return () => view.destroy();
  }, [texts.data, c.path]);
  if (texts.error) return <Notice>{messageOf(texts.error)}</Notice>;
  return <div ref={host} className="pb-3" />;
}
