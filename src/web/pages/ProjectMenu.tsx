import { useMutation } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
  Copy,
  ExternalLink,
  FolderInput,
  LayoutTemplate,
  LogOut,
  MoreHorizontal,
  Pencil,
  RotateCcw,
  Trash2,
  UserPlus,
} from "lucide-react";
import { useState } from "react";
import { MenuTrigger } from "react-aria-components";
import type { Folder, ProjectSummary } from "../../shared/protocol";
import { ShareDialog } from "../editor/ShareDialog";
import { api, messageOf } from "../lib/api";
import { ContextMenu, type ContextMenuState } from "../ui/context-menu";
import { Button, cx, Field, IconButton, Item, MenuList, Sheet, toast } from "../ui/controls";
import { refreshLibrary } from "./Library";

type Dialog = "rename" | "move" | "share" | "delete" | "leave" | null;

/** Everything that can be done with a document from the library. */
export function ProjectMenu({
  project: p,
  folders,
  meId,
  trash,
  menu,
}: {
  project: ProjectSummary;
  folders: Folder[];
  meId: string;
  trash: boolean;
  /** Opened by a right click anywhere on the document. */
  menu: ContextMenuState<null>;
}) {
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<Dialog>(null);
  const close = () => setDialog(null);
  const act = useMutation({
    mutationFn: async (fn: () => Promise<unknown>) => {
      await fn();
      await refreshLibrary();
    },
    onSuccess: close,
    onError: (e) => toast(messageOf(e), "error"),
  });
  const patch = (body: object, done?: string) =>
    act.mutate(async () => {
      await api.patch(`/projects/${p.id}`, body);
      if (done) toast(done);
    });
  const copy = (name: string, template = false) =>
    act.mutate(async () => {
      const { id } = await api.post<{ id: string }>("/projects", {
        name,
        source: { from: "project", id: p.id },
        folderId: template ? null : p.folderId,
        ...(template ? { template: { description: "", shared: false } } : {}),
      });
      if (p.isTemplate && !template) await navigate({ to: "/p/$id", params: { id } });
      else toast(template ? `Saved "${name}" to your templates.` : `Created "${name}".`);
    });

  const options = trash ? (
    <>
      <Item
        icon={<RotateCcw />}
        onAction={() => patch({ trashed: false }, `Restored "${p.name}".`)}
      >
        Restore
      </Item>
      <Item icon={<Trash2 />} danger onAction={() => setDialog("delete")}>
        Delete for good
      </Item>
    </>
  ) : (
    <>
      {p.isTemplate && (
        <Item icon={<Copy />} onAction={() => copy(p.name)}>
          Use this template
        </Item>
      )}
      {p.role !== "viewer" && (
        <Item icon={<Pencil />} onAction={() => setDialog("rename")}>
          {p.isTemplate ? "Edit details" : "Rename"}
        </Item>
      )}
      {!p.isTemplate && (
        <Item icon={<FolderInput />} onAction={() => setDialog("move")}>
          Move to folder
        </Item>
      )}
      {!p.isTemplate && (
        <Item icon={<UserPlus />} onAction={() => setDialog("share")}>
          Share
        </Item>
      )}
      {!p.isTemplate && (
        <Item icon={<Copy />} onAction={() => copy(`${p.name} (copy)`)}>
          Duplicate
        </Item>
      )}
      {!p.isTemplate && (
        <Item icon={<LayoutTemplate />} onAction={() => copy(p.name, true)}>
          Save as template
        </Item>
      )}
      {p.role === "owner" ? (
        <Item
          icon={<Trash2 />}
          danger
          onAction={() => patch({ trashed: true }, `Moved "${p.name}" to the trash.`)}
        >
          Move to trash
        </Item>
      ) : (
        !p.isTemplate && (
          <Item icon={<LogOut />} danger onAction={() => setDialog("leave")}>
            Leave
          </Item>
        )
      )}
    </>
  );

  return (
    <>
      <MenuTrigger>
        <IconButton label={`Options for ${p.name}`} className="-mr-2 size-8 pointer-coarse:size-11">
          <MoreHorizontal />
        </IconButton>
        <MenuList label="Options">{options}</MenuList>
      </MenuTrigger>
      <ContextMenu menu={menu}>
        {() => (
          <>
            {!trash && (
              <Item
                icon={<ExternalLink />}
                onAction={() => window.open(`/p/${p.id}`, "_blank", "noopener")}
              >
                Open in a new tab
              </Item>
            )}
            {options}
          </>
        )}
      </ContextMenu>
      {dialog === "rename" && (
        <Details project={p} busy={act.isPending} onClose={close} onSave={(b) => patch(b)} />
      )}
      {dialog === "share" && <ShareDialog project={p} meId={meId} onClose={close} />}
      {dialog === "move" && (
        <MoveDialog
          folders={folders}
          current={p.folderId}
          onClose={close}
          onPick={(folderId) => patch({ folderId })}
        />
      )}
      {dialog === "delete" && (
        <Sheet title={`Delete "${p.name}" for good?`} isOpen onClose={close}>
          <p className="mb-5 text-muted">
            This removes the document, its files and all versions, for everyone. It can't be undone.
          </p>
          <div className="flex gap-2">
            <Button
              look="danger"
              isDisabled={act.isPending}
              onPress={() => act.mutate(() => api.delete(`/projects/${p.id}`))}
            >
              Delete for good
            </Button>
            <Button onPress={close}>Keep it</Button>
          </div>
        </Sheet>
      )}
      {dialog === "leave" && (
        <Sheet title={`Leave "${p.name}"?`} isOpen onClose={close}>
          <p className="mb-5 text-muted">
            It disappears from your documents. To come back, you need a new invitation or a link.
          </p>
          <div className="flex gap-2">
            <Button
              look="danger"
              isDisabled={act.isPending}
              onPress={() =>
                act.mutate(() => api.put(`/projects/${p.id}/members/${meId}`, { role: null }))
              }
            >
              Leave
            </Button>
            <Button onPress={close}>Stay</Button>
          </div>
        </Sheet>
      )}
    </>
  );
}

function Details({
  project: p,
  busy,
  onClose,
  onSave,
}: {
  project: ProjectSummary;
  busy: boolean;
  onClose: () => void;
  onSave: (b: object) => void;
}) {
  const [name, setName] = useState(p.name);
  const [description, setDescription] = useState(p.description);
  const [shared, setShared] = useState(p.shared);
  const owner = p.role === "owner";
  return (
    <Sheet title={p.isTemplate ? "Template details" : "Rename document"} isOpen onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          onSave({ name, ...(p.isTemplate && owner ? { description, shared } : {}) });
        }}
      >
        <Field label="Name" value={name} onChange={setName} autoFocus />
        {p.isTemplate && owner && (
          <>
            <Field
              label="What it is for"
              value={description}
              onChange={setDescription}
              placeholder="Lab protocols for the physics course"
            />
            <ShareToggle value={shared} onChange={setShared} />
          </>
        )}
        <Button type="submit" look="primary" isDisabled={!name.trim() || busy}>
          Save
        </Button>
      </form>
    </Sheet>
  );
}

export function ShareToggle({
  value,
  onChange,
}: {
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3">
      <input
        type="checkbox"
        checked={value}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 size-5 accent-(--cyan)"
      />
      <span className="text-sm">
        <span className="block font-semibold">Offer it to everyone</span>
        <span className="text-muted">
          Everyone who uses Galley can start documents from it. Only you can change it.
        </span>
      </span>
    </label>
  );
}

function MoveDialog({
  folders,
  current,
  onClose,
  onPick,
}: {
  folders: Folder[];
  current: string | null;
  onClose: () => void;
  onPick: (id: string | null) => void;
}) {
  const rows: { id: string | null; name: string; depth: number }[] = [
    { id: null, name: "Documents", depth: 0 },
  ];
  const walk = (parentId: string | null, depth: number) => {
    for (const f of folders.filter((x) => x.parentId === parentId)) {
      rows.push({ id: f.id, name: f.name, depth });
      walk(f.id, depth + 1);
    }
  };
  walk(null, 1);
  return (
    <Sheet title="Move to folder" isOpen onClose={onClose}>
      {folders.length === 0 && (
        <p className="mb-3 text-sm text-muted">
          There are no folders yet. Create one in the library first.
        </p>
      )}
      <ul>
        {rows.map((r) => (
          <li key={r.id ?? "root"}>
            <button
              type="button"
              disabled={r.id === current}
              onClick={() => onPick(r.id)}
              style={{ paddingLeft: 12 + r.depth * 18 }}
              className={cx(
                "h-11 w-full truncate rounded-control pr-3 text-left text-sm font-medium",
                r.id === current ? "bg-cyan-tint" : "hover:bg-hover",
              )}
            >
              {r.name}
              {r.id === current && <span className="font-normal text-muted"> (it is here)</span>}
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
