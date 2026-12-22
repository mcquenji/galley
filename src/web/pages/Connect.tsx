import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, Copy } from "lucide-react";
import { api, messageOf, queryClient } from "../lib/api";
import { ago, date } from "../lib/format";
import { Button, IconButton, Notice, toast } from "../ui/controls";

interface Connection {
  clientId: string;
  name: string;
  scopes: string[];
  connectedAt: string;
  lastUsedAt: string | null;
}

function Copyable({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="mb-1.5 text-sm font-semibold">{label}</p>
      <div className="flex items-center gap-1 rounded-control border border-line bg-raised pl-3">
        <code className="min-w-0 flex-1 overflow-x-auto py-2 font-mono text-[13px] whitespace-nowrap">
          {value}
        </code>
        <IconButton
          label={`Copy ${label.toLowerCase()}`}
          onPress={() => void navigator.clipboard.writeText(value).then(() => toast("Copied"))}
        >
          <Copy />
        </IconButton>
      </div>
    </div>
  );
}

/** How to connect an AI app over MCP, and the apps that are connected. */
export function Connect() {
  const url = `${window.location.origin}/mcp`;
  const list = useQuery({
    queryKey: ["connections"],
    queryFn: () => api.get<Connection[]>("/connections"),
  });
  const disconnect = useMutation({
    mutationFn: (clientId: string) => api.delete("/connections", { clientId }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["connections"] }),
    onError: (e) => toast(messageOf(e), "error"),
  });
  return (
    <main className="mx-auto max-w-2xl px-5 py-8">
      <Link
        to="/"
        className="inline-flex items-center gap-2 text-sm font-medium text-muted hover:text-ink"
      >
        <ArrowLeft className="size-4" /> Documents
      </Link>
      <h1 className="mt-6 text-3xl font-bold">AI apps</h1>
      <p className="mt-2 max-w-prose text-muted">
        Claude, ChatGPT and other apps that support MCP can read and edit your documents. You
        approve each app by signing in, and can disconnect it here at any time.
      </p>
      <section className="mt-8 flex flex-col gap-5 rounded-panel bg-surface p-5">
        <Copyable label="Address" value={url} />
        <Copyable label="Claude Code" value={`claude mcp add --transport http galley ${url}`} />
        <p className="text-sm text-muted">
          In Claude, open Settings, then Connectors, and add a custom connector with the address
          above.
        </p>
      </section>
      <h2 className="mt-10 mb-3 text-lg font-bold">Connected</h2>
      {list.error && <Notice>{messageOf(list.error)}</Notice>}
      {list.data?.length === 0 && <p className="text-muted">No app is connected yet.</p>}
      <ul className="divide-y divide-line">
        {list.data?.map((c) => (
          <li key={c.clientId} className="flex items-center gap-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold">{c.name}</p>
              <p className="text-sm text-muted">
                {c.scopes.includes("projects:write") ? "Can read and edit" : "Can read"}, connected{" "}
                {date(c.connectedAt)}
                {c.lastUsedAt && `, last used ${ago(c.lastUsedAt)}`}
              </p>
            </div>
            <Button isDisabled={disconnect.isPending} onPress={() => disconnect.mutate(c.clientId)}>
              Disconnect
            </Button>
          </li>
        ))}
      </ul>
    </main>
  );
}
