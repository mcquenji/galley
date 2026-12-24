import { useMutation, useQuery } from "@tanstack/react-query";
import { Copy, Link2 } from "lucide-react";
import { useDeferredValue, useState } from "react";
import type { Person, Role } from "../../shared/protocol";
import { api, messageOf, queryClient, sharingQuery } from "../lib/api";
import { Avatar, Button, Field, IconButton, Notice, Sheet, toast } from "../ui/controls";

const selectClass =
  "h-9 rounded-control border border-line bg-raised px-2 text-sm pointer-coarse:h-11 pointer-coarse:text-base";

export function ShareDialog({
  project,
  meId,
  onClose,
}: {
  project: { id: string; name: string; role: Role };
  meId: string;
  onClose: () => void;
}) {
  const { id, role } = project;
  const sharing = useQuery(sharingQuery(id));
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query.trim());
  const people = useQuery({
    queryKey: ["people", q],
    queryFn: () => api.get<Person[]>(`/people?q=${encodeURIComponent(q)}`),
    enabled: q.length > 1,
  });
  const change = useMutation({
    mutationFn: async (fn: () => Promise<unknown>) => {
      await fn();
      await queryClient.invalidateQueries({ queryKey: ["sharing", id] });
      void queryClient.invalidateQueries({ queryKey: ["library"] });
    },
    onError: (e) => toast(messageOf(e), "error"),
  });
  const setMember = (userId: string, r: "editor" | "viewer" | null) =>
    change.mutate(() => api.put(`/projects/${id}/members/${userId}`, { role: r }));
  const linkUrl = (token: string) => new URL(`/join/${token}`, window.location.origin).href;
  const copy = (token: string) =>
    void navigator.clipboard.writeText(linkUrl(token)).then(() => toast("Link copied"));

  const s = sharing.data;
  const known = new Set([s?.owner.id, ...(s?.members.map((m) => m.id) ?? [])]);
  const found = (people.data ?? []).filter((p) => !known.has(p.id));
  return (
    <Sheet title={`Share "${project.name}"`} isOpen onClose={onClose}>
      <div className="flex flex-col gap-6">
        {sharing.error && <Notice>{messageOf(sharing.error)}</Notice>}
        {role !== "viewer" && (
          <div>
            <Field
              label="Add people"
              value={query}
              onChange={setQuery}
              placeholder={s?.searchable === false ? "Email" : "Name or email"}
              hint={
                s?.searchable === false
                  ? "Enter the whole address of someone who has signed in to Galley before. Send others a link."
                  : "Finds people who have signed in to Galley before. Send others a link."
              }
            />
            {q.length > 1 && (
              <ul className="mt-2">
                {found.map((p) => (
                  <li key={p.id} className="flex items-center gap-3 py-1.5">
                    <Avatar person={p} />
                    <PersonText person={p} />
                    <Button
                      isPending={change.isPending}
                      onPress={() => {
                        setMember(p.id, "editor");
                        setQuery("");
                      }}
                    >
                      Add
                    </Button>
                  </li>
                ))}
                {people.data && !found.length && (
                  <li className="py-2 text-sm text-muted">Nobody new matches.</li>
                )}
              </ul>
            )}
          </div>
        )}
        {s && (
          <ul className="flex flex-col gap-1">
            <li className="flex items-center gap-3 py-1.5">
              <Avatar person={s.owner} />
              <PersonText person={s.owner} me={s.owner.id === meId} />
              <span className="text-sm text-muted">Owner</span>
            </li>
            {s.members.map((m) => (
              <li key={m.id} className="flex items-center gap-3 py-1.5">
                <Avatar person={m} />
                <PersonText person={m} me={m.id === meId} />
                {role === "owner" ? (
                  <select
                    aria-label={`Access for ${m.name}`}
                    value={m.role}
                    onChange={(e) =>
                      setMember(
                        m.id,
                        e.target.value === "none" ? null : (e.target.value as "editor"),
                      )
                    }
                    className={selectClass}
                  >
                    <option value="editor">Can edit</option>
                    <option value="viewer">Can view</option>
                    <option value="none">Remove</option>
                  </select>
                ) : (
                  <span className="text-sm text-muted">
                    {m.role === "editor" ? "Can edit" : "Can view"}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        {s && role !== "viewer" && (
          <div>
            <h3 className="text-sm font-semibold">Links</h3>
            <p className="mb-2 text-[13px] text-muted">
              Whoever opens a link joins the project, if they can sign in to Galley.
            </p>
            {(["editor", "viewer"] as const).map((r) => {
              const link = s.links.find((l) => l.role === r);
              return (
                <div key={r} className="flex items-center gap-2 py-1">
                  <Link2 className="size-4 text-muted" />
                  <span className="flex-1 text-sm">{r === "editor" ? "Can edit" : "Can view"}</span>
                  {link && (
                    <IconButton label="Copy link" onPress={() => copy(link.token)}>
                      <Copy />
                    </IconButton>
                  )}
                  {role === "owner" ? (
                    <Button
                      isPending={change.isPending}
                      onPress={() =>
                        change.mutate(async () => {
                          const { token } = await api.put<{ token: string | null }>(
                            `/projects/${id}/link`,
                            { role: r, on: !link },
                          );
                          if (token)
                            await navigator.clipboard.writeText(linkUrl(token)).then(
                              () => toast("Link created and copied"),
                              () => toast("Link created"),
                            );
                        })
                      }
                    >
                      {link ? "Turn off" : "Create link"}
                    </Button>
                  ) : (
                    !link && <span className="text-sm text-muted">Off</span>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Sheet>
  );
}

const PersonText = ({ person, me }: { person: Person; me?: boolean }) => (
  <span className="min-w-0 flex-1 text-sm">
    <span className="block truncate font-medium">
      {person.name}
      {me && " (you)"}
    </span>
    <span className="block truncate text-muted">{person.email}</span>
  </span>
);
