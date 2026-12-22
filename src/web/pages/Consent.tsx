import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { meQuery } from "../lib/api";
import { authClient, signOut } from "../lib/auth";
import { Button, Notice, Register } from "../ui/controls";
import { Failure } from "./Failure";

interface PublicClient {
  client_name?: string;
  client_uri?: string;
}
const hostOf = (v: string | null | undefined) => {
  try {
    return v ? new URL(v).host : null;
  } catch {
    return null;
  }
};

const READ = [
  "Read your documents",
  "All projects you own or that are shared with you, their files and versions, and exports of them.",
];
const WRITE = [
  "Change your documents",
  "Create projects, edit, move and delete files, and restore versions. A version is saved before its first change.",
];

/** Where Galley's OAuth server sends people to approve an app. */
export function Consent() {
  const params = new URLSearchParams(window.location.search);
  const clientId = params.get("client_id");
  const scopes = (params.get("scope") ?? "").split(" ").filter(Boolean);
  const canWrite = scopes.includes("projects:write");
  const [write, setWrite] = useState(true);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const { data: me } = useQuery(meQuery);
  const client = useQuery({
    queryKey: ["oauth-client", clientId],
    enabled: Boolean(clientId),
    retry: false,
    queryFn: async (): Promise<PublicClient> => {
      const res = await fetch(
        `/api/auth/oauth2/public-client?client_id=${encodeURIComponent(clientId ?? "")}`,
      );
      if (!res.ok)
        throw new Error("This connection request is not valid. Start again from the app.");
      return res.json();
    },
  });
  if (!clientId) return <Failure error={new Error("This connection request is not valid.")} />;
  if (client.error) return <Failure error={client.error} />;

  const decide = async (accept: boolean) => {
    setBusy(true);
    setFailed(false);
    const scope = scopes.filter((s) => s !== "projects:write" || write).join(" ");
    const { data } = await authClient.oauth2.consent(accept ? { accept, scope } : { accept });
    const url = (data as { url?: string } | null)?.url;
    if (url) window.location.href = url;
    else {
      setBusy(false);
      setFailed(true);
    }
  };
  const site = hostOf(client.data?.client_uri) ?? hostOf(clientId);
  const name = client.data?.client_name ?? site ?? "An app";
  const target = hostOf(params.get("redirect_uri"));
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 px-6 py-12">
      <Register className="size-12" />
      <div>
        <h1 className="text-3xl leading-tight font-bold text-balance">
          {client.isPending ? "One moment" : `Let ${name} work in Galley?`}
        </h1>
        {(site ?? target) && (
          <p className="mt-2 text-muted">
            It asks from <span className="font-medium text-ink">{site ?? target}</span>. Only allow
            apps you started connecting yourself.
          </p>
        )}
      </div>
      <ul className="flex flex-col gap-4 rounded-panel bg-surface p-5">
        <li>
          <p className="font-semibold">{READ[0]}</p>
          <p className="text-sm text-muted">{READ[1]}</p>
        </li>
        {canWrite && (
          <li>
            <label className="flex cursor-pointer gap-3">
              <span className="flex-1">
                <span className="block font-semibold">{WRITE[0]}</span>
                <span className="block text-sm text-muted">{WRITE[1]}</span>
              </span>
              <input
                type="checkbox"
                checked={write}
                onChange={(e) => setWrite(e.target.checked)}
                className="mt-1 size-5 accent-(--cyan)"
              />
            </label>
          </li>
        )}
      </ul>
      {failed && <Notice>This didn't work. Start again from the app.</Notice>}
      <div className="flex gap-2">
        <Button
          look="primary"
          className="flex-1"
          isDisabled={busy || client.isPending}
          onPress={() => void decide(true)}
        >
          Allow
        </Button>
        <Button className="flex-1" isDisabled={busy} onPress={() => void decide(false)}>
          Don't allow
        </Button>
      </div>
      {me && (
        <p className="text-sm text-muted">
          Signed in as {me.name}.{" "}
          <button type="button" className="underline hover:text-ink" onClick={() => void signOut()}>
            Not you?
          </button>
        </p>
      )}
    </main>
  );
}
