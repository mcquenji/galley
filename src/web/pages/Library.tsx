import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useRouteContext, useSearch } from "@tanstack/react-router";
import {
  ChevronRight,
  ExternalLink,
  Files,
  Folder as FolderIcon,
  FolderPlus,
  Import,
  LayoutTemplate,
  LogOut,
  Menu as MenuIcon,
  MoreHorizontal,
  Pencil,
  Plug,
  Plus,
  Search,
  Trash2,
  Users,
} from "lucide-react";
import {
  type DragEvent,
  Fragment,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useState,
} from "react";
import { Button as AriaButton, MenuSection, MenuTrigger, Separator } from "react-aria-components";
import type { Folder, ProjectSummary } from "../../shared/protocol";
import { api, libraryQuery, messageOf, queryClient } from "../lib/api";
import { signOut } from "../lib/auth";
import { ago } from "../lib/format";
import { setTheme, type Theme, useTheme } from "../lib/theme";
import { ContextMenu, useContextMenu } from "../ui/context-menu";
import {
  Avatar,
  Button,
  cx,
  Field,
  IconButton,
  Item,
  MenuList,
  Notice,
  Register,
  Sheet,
  toast,
} from "../ui/controls";
import { SettingsSection } from "../ui/settings";
import { ImportTypst } from "./ImportTypst";
import { NewDocument } from "./NewDocument";
import { ProjectMenu } from "./ProjectMenu";

type View = "templates" | "trash" | "shared";
const DRAG_TYPE = "application/x-galley-project";

export const refreshLibrary = () => queryClient.invalidateQueries({ queryKey: ["library"] });

export function Library() {
  const { me } = useRouteContext({ from: "/app" });
  const { folder: folderId, view } = useSearch({ from: "/app/" });
  const navigate = useNavigate();
  const { data, error } = useQuery(libraryQuery);
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState<"document" | "template" | "import" | null>(null);
  const [navOpen, setNavOpen] = useState(false);
  const [folderDialog, setFolderDialog] = useState<
    { parentId: string | null } | { folder: Folder } | null
  >(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: arriving somewhere ends the search
  useEffect(() => {
    setNavOpen(false);
    setQuery("");
  }, [folderId, view]);

  const folders = data?.folders ?? [];
  const folder = folders.find((f) => f.id === folderId) ?? null;
  const trail = useMemo(() => {
    const out: Folder[] = [];
    let f = folder;
    while (f && out.length < 50) {
      out.unshift(f);
      const parent: string | null = f.parentId;
      f = folders.find((x) => x.id === parent) ?? null;
    }
    return out;
  }, [folder, folders]);

  const q = query.trim().toLowerCase();
  const projects = (view === "templates" ? data?.templates : data?.projects) ?? [];
  const shown = (
    view === "trash" ? [...(data?.projects ?? []), ...(data?.templates ?? [])] : projects
  )
    .filter((p) => (view === "trash" ? p.trashedAt : !p.trashedAt))
    .filter((p) =>
      q
        ? `${p.name} ${p.title ?? ""} ${p.owner.name}`.toLowerCase().includes(q)
        : view === "shared"
          ? p.role !== "owner"
          : view || p.folderId === (folder?.id ?? null),
    );
  const subfolders = view || q ? [] : folders.filter((f) => f.parentId === (folder?.id ?? null));

  const place = useMutation({
    mutationFn: (v: { project: string; folderId: string | null }) =>
      api.patch(`/projects/${v.project}`, { folderId: v.folderId }),
    onSuccess: refreshLibrary,
    onError: (e) => toast(messageOf(e), "error"),
  });
  const drop = (to: string | null) => ({
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
      e.preventDefault();
      e.currentTarget.setAttribute("data-over", "");
    },
    onDragLeave: (e: DragEvent) => e.currentTarget.removeAttribute("data-over"),
    onDrop: (e: DragEvent) => {
      e.currentTarget.removeAttribute("data-over");
      const project = e.dataTransfer.getData(DRAG_TYPE);
      if (project) place.mutate({ project, folderId: to });
    },
  });

  const removeFolder = async (f: Folder) => {
    try {
      await api.delete(`/folders/${f.id}`);
      await refreshLibrary();
      toast(`Removed "${f.name}". Its documents moved up one level.`);
      if (f.id === folder?.id)
        await navigate({ to: "/", search: f.parentId ? { folder: f.parentId } : {} });
    } catch (e) {
      toast(messageOf(e), "error");
    }
  };
  const folderOptions = (f: Folder) => (
    <>
      <Item icon={<Pencil />} onAction={() => setFolderDialog({ folder: f })}>
        Rename folder
      </Item>
      <Item icon={<Trash2 />} danger onAction={() => void removeFolder(f)}>
        Remove folder
      </Item>
    </>
  );
  /** Null for the empty space around the documents. */
  const menu = useContextMenu<Folder | null>();
  const onFolder = (f: Folder) => ({
    onContextMenu: (e: MouseEvent) => menu.open(e, f),
  });

  const title =
    view === "templates"
      ? "Templates"
      : view === "trash"
        ? "Trash"
        : view === "shared"
          ? "Shared with me"
          : (folder?.name ?? "Documents");

  const nav = (inSheet: boolean) => (
    <nav aria-label="Library" className="flex flex-col gap-0.5">
      <NavLink active={!view && !folder} search={{}} icon={<Files />} {...drop(null)}>
        Documents
      </NavLink>
      <FolderTree
        folders={folders}
        parentId={null}
        depth={1}
        current={folder?.id}
        propsOf={(f) => ({ ...drop(f.id), ...(inSheet ? {} : onFolder(f)) })}
      />
      <NavLink active={view === "shared"} search={{ view: "shared" }} icon={<Users />}>
        Shared with me
      </NavLink>
      <NavLink
        active={view === "templates"}
        search={{ view: "templates" }}
        icon={<LayoutTemplate />}
      >
        Templates
      </NavLink>
      <NavLink active={view === "trash"} search={{ view: "trash" }} icon={<Trash2 />}>
        Trash
      </NavLink>
    </nav>
  );

  return (
    <div className="flex min-h-dvh">
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col gap-5 overflow-y-auto border-r border-line bg-surface p-3 md:flex">
        <Wordmark />
        {nav(false)}
        <Account name={me.name} id={me.id} />
      </aside>

      <main
        className="min-w-0 flex-1 px-4 pt-3 pb-28 sm:px-8 md:pt-7"
        {...(view === "trash" ? {} : { onContextMenu: (e) => menu.open(e, null) })}
      >
        <div className="mb-4 flex items-center justify-between md:hidden">
          <div className="flex items-center">
            <IconButton label="Folders" className="-ml-2" onPress={() => setNavOpen(true)}>
              <MenuIcon />
            </IconButton>
            <Wordmark />
          </div>
          <Account name={me.name} id={me.id} compact />
        </div>

        <header className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <div className="min-w-0 flex-1 basis-60">
            {trail.length > 0 && !view && (
              <p className="flex flex-wrap items-center gap-1 text-sm text-muted">
                <Link to="/" search={{}} className="hover:text-ink" {...drop(null)}>
                  Documents
                </Link>
                {trail.slice(0, -1).map((f) => (
                  <Fragment key={f.id}>
                    <ChevronRight className="size-3.5" />
                    <Link
                      to="/"
                      search={{ folder: f.id }}
                      className="hover:text-ink"
                      {...drop(f.id)}
                    >
                      {f.name}
                    </Link>
                  </Fragment>
                ))}
              </p>
            )}
            <div className="flex items-center gap-1">
              <h1 className="truncate text-3xl font-extrabold tracking-[-0.02em]">{title}</h1>
              {folder && !view && (
                <MenuTrigger>
                  <IconButton label="Folder options">
                    <MoreHorizontal />
                  </IconButton>
                  <MenuList label="Folder options">{folderOptions(folder)}</MenuList>
                </MenuTrigger>
              )}
            </div>
          </div>
          <label className="relative order-last w-full sm:order-none sm:w-56">
            <span className="sr-only">Search documents</span>
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search"
              className="h-9 w-full rounded-control border border-line bg-surface pr-3 pl-9 text-base outline-offset-0 placeholder:text-muted pointer-coarse:h-11 sm:text-sm"
            />
          </label>
          {!view && (
            // On phones, "New document" leads there too.
            <Button look="quiet" className="max-sm:hidden" onPress={() => setCreating("import")}>
              <Import /> Import
            </Button>
          )}
          {!view && (
            <Button onPress={() => setFolderDialog({ parentId: folder?.id ?? null })}>
              <FolderPlus /> New folder
            </Button>
          )}
          {view !== "trash" && (
            <Button
              look="primary"
              onPress={() => setCreating(view === "templates" ? "template" : "document")}
            >
              <Plus /> {view === "templates" ? "New template" : "New document"}
            </Button>
          )}
        </header>

        {error && (
          <div className="mt-6">
            <Notice>{messageOf(error)}</Notice>
          </div>
        )}
        {subfolders.length > 0 && (
          <ul className="mt-7 flex flex-wrap gap-2">
            {subfolders.map((f) => (
              <li key={f.id}>
                <Link
                  to="/"
                  search={{ folder: f.id }}
                  {...drop(f.id)}
                  {...onFolder(f)}
                  className="flex h-11 items-center gap-2.5 rounded-control bg-surface pr-4 pl-3 text-sm font-medium hover:bg-raised data-over:outline-2 data-over:outline-cyan"
                >
                  <FolderIcon className="size-[18px] text-cyan" />
                  {f.name}
                </Link>
              </li>
            ))}
          </ul>
        )}

        {data && shown.length === 0 ? (
          <Empty
            view={q ? "search" : view}
            inFolder={folder !== null}
            hasFolders={subfolders.length > 0}
          />
        ) : (
          <ul className="mt-8 grid grid-cols-[repeat(auto-fill,minmax(min(42%,190px),1fr))] gap-x-6 gap-y-9 sm:gap-x-10">
            {shown.map((p) => (
              <Document key={p.id} project={p} view={view} folders={folders} meId={me.id} />
            ))}
          </ul>
        )}
      </main>

      <ContextMenu menu={menu}>
        {(f) =>
          f ? (
            <>
              <Item
                icon={<ExternalLink />}
                onAction={() => window.open(`/?folder=${f.id}`, "_blank", "noopener")}
              >
                Open in a new tab
              </Item>
              <Item icon={<FolderPlus />} onAction={() => setFolderDialog({ parentId: f.id })}>
                New folder in here
              </Item>
              {folderOptions(f)}
            </>
          ) : view === "templates" ? (
            <Item icon={<Plus />} onAction={() => setCreating("template")}>
              New template
            </Item>
          ) : (
            <>
              <Item icon={<Plus />} onAction={() => setCreating("document")}>
                New document
              </Item>
              {!view && (
                <Item
                  icon={<FolderPlus />}
                  onAction={() => setFolderDialog({ parentId: folder?.id ?? null })}
                >
                  New folder
                </Item>
              )}
              {!view && (
                <Item icon={<Import />} onAction={() => setCreating("import")}>
                  Import
                </Item>
              )}
            </>
          )
        }
      </ContextMenu>
      <Sheet title="Library" isOpen={navOpen} onClose={() => setNavOpen(false)}>
        {nav(true)}
      </Sheet>
      {creating === "import" && (
        <ImportTypst
          folderId={view ? null : (folder?.id ?? null)}
          folderName={view ? null : (folder?.name ?? null)}
          onClose={() => setCreating(null)}
        />
      )}
      {creating && creating !== "import" && (
        <NewDocument
          asTemplate={creating === "template"}
          folderId={view ? null : (folder?.id ?? null)}
          onImport={() => setCreating("import")}
          onClose={() => setCreating(null)}
        />
      )}
      {folderDialog && (
        <FolderDialog
          {...("folder" in folderDialog
            ? { folder: folderDialog.folder }
            : { parentId: folderDialog.parentId })}
          onClose={() => setFolderDialog(null)}
        />
      )}
    </div>
  );
}

const Wordmark = () => (
  <Link to="/" search={{}} className="flex items-center gap-2 px-2 py-1">
    <Register className="size-6" />
    <span className="text-xl font-extrabold tracking-[-0.03em]">Galley</span>
  </Link>
);

type RowProps = Partial<Record<"onDragOver" | "onDragLeave" | "onDrop", (e: DragEvent) => void>> & {
  onContextMenu?: (e: MouseEvent) => void;
};

function NavLink({
  active,
  search,
  icon,
  children,
  depth = 0,
  ...rest
}: {
  active: boolean;
  search: { folder?: string; view?: View };
  icon: ReactNode;
  children: ReactNode;
  depth?: number;
} & RowProps) {
  return (
    <Link
      to="/"
      search={search}
      {...rest}
      aria-current={active ? "page" : undefined}
      style={{ paddingLeft: 10 + depth * 16 }}
      className={cx(
        "flex h-9 items-center gap-2.5 rounded-control pr-2 text-sm font-medium data-over:outline-2 data-over:outline-cyan pointer-coarse:h-11 [&_svg]:size-[17px] [&_svg]:shrink-0",
        active ? "bg-cyan-tint" : "text-muted hover:bg-hover hover:text-ink",
      )}
    >
      {icon}
      <span className="truncate">{children}</span>
    </Link>
  );
}

function FolderTree({
  folders,
  parentId,
  depth,
  current,
  propsOf,
}: {
  folders: Folder[];
  parentId: string | null;
  depth: number;
  current: string | undefined;
  /** What else a folder can do: take documents, and open its menu. */
  propsOf: (f: Folder) => RowProps;
}): ReactNode {
  return folders
    .filter((f) => f.parentId === parentId)
    .map((f) => (
      <Fragment key={f.id}>
        <NavLink
          active={f.id === current}
          search={{ folder: f.id }}
          icon={<FolderIcon />}
          depth={depth}
          {...propsOf(f)}
        >
          {f.name}
        </NavLink>
        <FolderTree
          folders={folders}
          parentId={f.id}
          depth={depth + 1}
          current={current}
          propsOf={propsOf}
        />
      </Fragment>
    ));
}

function Account({ name, id, compact }: { name: string; id: string; compact?: boolean }) {
  const theme = useTheme();
  const navigate = useNavigate();
  return (
    <div className={compact ? "" : "mt-auto"}>
      <MenuTrigger>
        <AriaButton
          aria-label="Account and settings"
          className="flex w-full items-center gap-2.5 rounded-control p-1.5 text-left text-sm font-medium hover:bg-hover"
        >
          <Avatar person={{ id, name }} />
          {!compact && <span className="truncate">{name}</span>}
        </AriaButton>
        <MenuList label="Account and settings">
          <MenuSection
            aria-label="Appearance"
            selectionMode="single"
            disallowEmptySelection
            selectedKeys={[theme]}
            onSelectionChange={(k) => setTheme([...k][0] as Theme)}
          >
            <Item id="system">Theme of the device</Item>
            <Item id="light">Light theme</Item>
            <Item id="dark">Dark theme</Item>
          </MenuSection>
          <Separator className="my-1 h-px bg-line" />
          <SettingsSection />
          <Separator className="my-1 h-px bg-line" />
          <Item icon={<Plug />} onAction={() => void navigate({ to: "/connect" })}>
            AI apps
          </Item>
          <Item icon={<LogOut />} onAction={() => void signOut()}>
            Sign out
          </Item>
        </MenuList>
      </MenuTrigger>
    </div>
  );
}

export function Thumbnail({ src, picked }: { src: string | null; picked?: boolean }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="flex aspect-[1/1.32] w-full items-end justify-center [container-type:inline-size]">
      <div className={cx("sheet", picked && "picked")}>
        <div className="paper">
          {src && !failed ? (
            <img
              src={src}
              alt=""
              loading="lazy"
              draggable={false}
              onError={() => setFailed(true)}
              className="block max-h-[132cqw] max-w-[93cqw]"
            />
          ) : (
            <div className="h-[131cqw] w-[92.6cqw]" />
          )}
        </div>
      </div>
    </div>
  );
}
export const thumbnailOf = (p: ProjectSummary) =>
  p.thumbnail ? `/api/projects/${p.id}/thumbnail?v=${p.thumbnail}` : null;

function Document({
  project: p,
  view,
  folders,
  meId,
}: {
  project: ProjectSummary;
  view: View | undefined;
  folders: Folder[];
  meId: string;
}) {
  const label = (
    <>
      <Thumbnail src={thumbnailOf(p)} />
      <span className="mt-4 block truncate font-semibold">{p.name}</span>
    </>
  );
  const about = p.isTemplate
    ? p.description ||
      (p.shared ? `Shared by ${p.role === "owner" ? "you" : p.owner.name}` : "Only for you")
    : p.role === "owner"
      ? `Edited ${ago(p.editedAt)}`
      : `${p.owner.name}, edited ${ago(p.editedAt)}`;
  const menu = useContextMenu<null>();
  return (
    <li className="min-w-0" onContextMenu={(e) => menu.open(e, null)}>
      {p.trashedAt ? (
        <div className="opacity-70">{label}</div>
      ) : (
        <Link
          to="/p/$id"
          params={{ id: p.id }}
          className="block"
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData(DRAG_TYPE, p.id);
            e.dataTransfer.effectAllowed = "move";
          }}
        >
          {label}
        </Link>
      )}
      <div className="flex min-h-9 items-center gap-1">
        <p className="min-w-0 flex-1 truncate text-[13px] text-muted">{about}</p>
        {p.memberCount > 1 && (
          <span className="flex items-center gap-1 text-[13px] text-muted">
            <Users className="size-3.5" />
            <span className="sr-only">Shared, people:</span>
            {p.memberCount}
          </span>
        )}
        <ProjectMenu
          project={p}
          folders={folders}
          meId={meId}
          trash={view === "trash"}
          menu={menu}
        />
      </div>
    </li>
  );
}

function Empty({
  view,
  inFolder,
  hasFolders,
}: {
  view: View | "search" | undefined;
  inFolder: boolean;
  hasFolders: boolean;
}) {
  const [title, text] =
    view === "search"
      ? ["No document matches", "Search looks at names, titles and owners, in every folder."]
      : view === "trash"
        ? ["The trash is empty", "Documents you delete stay here until you remove them for good."]
        : view === "shared"
          ? ["Nothing shared yet", "Documents others share with you show up here."]
          : view === "templates"
            ? [
                "No templates of your own yet",
                "Make one here, or open the menu of any document and choose “Save as template”. You can share templates with everyone who uses Galley.",
              ]
            : hasFolders
              ? ["No documents outside folders", "Start one here, or open a folder."]
              : [
                  inFolder ? "This folder is empty" : "No documents yet",
                  "Start with a blank page, a template, or a ZIP from typst.app.",
                ];
  return (
    <div className="mt-16 max-w-md">
      <h2 className="text-xl font-bold">{title}</h2>
      <p className="mt-1.5 text-muted text-pretty">{text}</p>
    </div>
  );
}

function FolderDialog({
  parentId = null,
  folder,
  onClose,
}: {
  parentId?: string | null;
  folder?: Folder;
  onClose: () => void;
}) {
  const [name, setName] = useState(folder?.name ?? "");
  const save = useMutation({
    mutationFn: async () => {
      if (folder) await api.patch(`/folders/${folder.id}`, { name });
      else await api.post("/folders", { name, parentId });
    },
    onSuccess: async () => {
      await refreshLibrary();
      onClose();
    },
  });
  return (
    <Sheet title={folder ? "Rename folder" : "New folder"} isOpen onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
        className="flex flex-col gap-4"
      >
        <Field
          label="Name"
          value={name}
          onChange={setName}
          autoFocus
          error={save.error && messageOf(save.error)}
        />
        <Button type="submit" look="primary" isDisabled={!name.trim() || save.isPending}>
          {folder ? "Rename folder" : "Create folder"}
        </Button>
      </form>
    </Sheet>
  );
}
