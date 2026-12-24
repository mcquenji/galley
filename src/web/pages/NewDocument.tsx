import { useMutation, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { FileArchive, Import, Search } from "lucide-react";
import { useDeferredValue, useRef, useState } from "react";
import { api, libraryQuery, messageOf } from "../lib/api";
import { Button, Field, Notice, Sheet } from "../ui/controls";
import { refreshLibrary, Thumbnail, thumbnailOf } from "./Library";
import { ShareToggle } from "./ProjectMenu";

type Source =
  | { from: "blank"; language?: "latex" }
  | { from: "starter"; slug: string }
  | { from: "project"; id: string }
  | { from: "universe"; name: string };
interface UniverseTemplate {
  name: string;
  version: string;
  description: string;
}
const keyOf = (s: Source) => Object.values(s).join(":");

/** Name it, pick what to start from, and it opens. */
export function NewDocument({
  asTemplate,
  folderId,
  onImport,
  onClose,
}: {
  asTemplate: boolean;
  folderId: string | null;
  /** Goes on to the import from typst.app or Overleaf. */
  onImport: () => void;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const { data } = useQuery(libraryQuery);
  const [name, setName] = useState("");
  const [suggested, setSuggested] = useState("");
  const [description, setDescription] = useState("");
  const [shared, setShared] = useState(false);
  const [source, setSource] = useState<Source>({ from: "blank" });
  const [query, setQuery] = useState("");
  const search = useDeferredValue(query.trim());
  const zip = useRef<HTMLInputElement>(null);
  const universe = useQuery({
    queryKey: ["universe", search],
    queryFn: () => api.get<UniverseTemplate[]>(`/universe?q=${encodeURIComponent(search)}`),
    enabled: search.length > 1,
    staleTime: 60 * 60_000,
    placeholderData: (old) => old,
  });
  const open = async (id: string) => {
    await refreshLibrary();
    await navigate({ to: "/p/$id", params: { id } });
  };
  const create = useMutation({
    mutationFn: () =>
      api.post<{ id: string }>("/projects", {
        name: name.trim() || suggested || (asTemplate ? "New template" : "New document"),
        source,
        folderId,
        ...(asTemplate ? { template: { description, shared } } : {}),
      }),
    onSuccess: ({ id }) => open(id),
  });
  const upload = useMutation({
    mutationFn: (file: File) => {
      const q = new URLSearchParams({ name: name.trim() || file.name.replace(/\.zip$/i, "") });
      if (folderId) q.set("folder", folderId);
      return api.post<{ id: string }>(`/import?${q}`, file);
    },
    onSuccess: ({ id }) => open(id),
  });
  const busy = create.isPending || upload.isPending;
  const error = create.error ?? upload.error;
  const pick = (s: Source, label: string) => {
    setSource(s);
    setSuggested(s.from === "blank" ? "" : label);
  };
  const q = search.toLowerCase();
  const own = (data?.templates ?? []).filter(
    (t) => !t.trashedAt && `${t.name} ${t.description}`.toLowerCase().includes(q),
  );
  const starters = (data?.starters ?? []).filter((s) =>
    `${s.name} ${s.description}`.toLowerCase().includes(q),
  );
  const option = (s: Source, label: string, about: string, src: string | null) => (
    <label key={keyOf(s)} className="block cursor-pointer">
      <input
        type="radio"
        name="source"
        className="peer sr-only"
        checked={keyOf(source) === keyOf(s)}
        onChange={() => pick(s, label)}
      />
      <div className="rounded-md peer-focus-visible:outline-2 peer-focus-visible:outline-offset-12 peer-focus-visible:outline-cyan">
        <Thumbnail src={src} picked={keyOf(source) === keyOf(s)} />
        <span className="mt-3.5 block truncate text-sm font-semibold">{label}</span>
        <span className="line-clamp-2 text-xs text-muted">{about}</span>
      </div>
    </label>
  );
  return (
    <Sheet title={asTemplate ? "New template" : "New document"} isOpen onClose={onClose} size="lg">
      <form
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Name"
            value={name}
            onChange={setName}
            placeholder={suggested || (asTemplate ? "Lab protocol" : "Exercise sheet 3")}
            autoFocus={window.matchMedia("(pointer: fine)").matches}
          />
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-semibold">Start from</span>
            <span className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
                placeholder="Search templates and Typst Universe"
                className="h-10 w-full rounded-control border border-line bg-raised pr-3 pl-9 text-base outline-offset-0 placeholder:text-muted pointer-coarse:h-11 sm:text-sm"
              />
            </span>
          </label>
        </div>
        {asTemplate && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="What it is for" value={description} onChange={setDescription} />
            <ShareToggle value={shared} onChange={setShared} />
          </div>
        )}
        <fieldset className="-mx-3 max-h-[52dvh] overflow-y-auto px-3 py-3">
          <legend className="sr-only">Start from</legend>
          <div className="grid grid-cols-2 gap-x-7 gap-y-7 sm:grid-cols-4 lg:grid-cols-5">
            {!q && option({ from: "blank" }, "Blank page", "An empty main.typ", null)}
            {!q &&
              data?.latex &&
              option(
                { from: "blank", language: "latex" },
                "Blank LaTeX document",
                "A main.tex with a title",
                null,
              )}
            {own.map((t) =>
              option(
                { from: "project", id: t.id },
                t.name,
                t.description || (t.role === "owner" ? "Your template" : `By ${t.owner.name}`),
                thumbnailOf(t),
              ),
            )}
            {starters.map((s) =>
              option(
                { from: "starter", slug: s.slug },
                s.name,
                s.description,
                `/api/starters/${s.slug}`,
              ),
            )}
            {search.length > 1 &&
              universe.data?.map((t) =>
                option(
                  { from: "universe", name: t.name },
                  t.name,
                  t.description,
                  `https://packages.typst.org/preview/thumbnails/${t.name}-${t.version}-small.webp`,
                ),
              )}
          </div>
          {search.length > 1 && universe.error && (
            <p className="mt-4 text-sm text-muted">{messageOf(universe.error)}</p>
          )}
          {search.length > 1 && universe.data?.length === 0 && !own.length && !starters.length && (
            <p className="text-sm text-muted">No template matches "{search}".</p>
          )}
        </fieldset>
        {error && <Notice>{messageOf(error)}</Notice>}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" look="primary" isDisabled={busy}>
            {create.isPending ? "Creating…" : asTemplate ? "Create template" : "Create document"}
          </Button>
          {!asTemplate && (
            <>
              <Button look="quiet" isDisabled={busy} onPress={() => zip.current?.click()}>
                <FileArchive /> {upload.isPending ? "Importing…" : "Import a ZIP"}
              </Button>
              <Button look="quiet" isDisabled={busy} onPress={onImport}>
                <Import /> Import from typst.app{data?.latex && " or Overleaf"}
              </Button>
            </>
          )}
          <input
            ref={zip}
            type="file"
            accept=".zip,application/zip"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) upload.mutate(f);
              e.target.value = "";
            }}
          />
        </div>
      </form>
    </Sheet>
  );
}
