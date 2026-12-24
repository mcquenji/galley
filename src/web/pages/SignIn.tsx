import { useQuery } from "@tanstack/react-query";
import { useSearch } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { messageOf, providersQuery } from "../lib/api";
import { signIn } from "../lib/auth";
import { Button, Notice, Register } from "../ui/controls";

const ERRORS: Record<string, string> = {
  missing_role: "Your account isn't in the group that can use Galley. Ask the admin for access.",
  access_revoked: "Your sign-in is no longer valid. Sign in again.",
  email_not_allowed:
    "Your email address isn't on the list for this Galley. Ask the admin for access.",
  email_not_verified: "Confirm your email address with this provider first, then sign in again.",
  email_not_found: "This provider didn't share your email address, which Galley needs.",
  account_not_linked:
    "There is already an account with this email address. Sign in the way you did before.",
};

/** The sign-in page. The sheet beside it is set in the source shown on it. */
export function SignIn() {
  const search = useSearch({ from: "/sign-in" });
  const providers = useQuery(providersQuery);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(
    search.error ? (ERRORS[search.error] ?? "Signing in didn't work. Try again.") : null,
  );
  // Going back from the provider shows this page as it was left, with its buttons off.
  useEffect(() => {
    const back = (e: PageTransitionEvent) => e.persisted && setBusy(null);
    window.addEventListener("pageshow", back);
    return () => window.removeEventListener("pageshow", back);
  }, []);
  // An app's connection request arrives here with its parameters; the auth
  // client carries them along, so signing in continues at the consent page.
  const start = async (provider: string) => {
    setBusy(provider);
    setError(null);
    try {
      const r = await signIn(provider, search.next);
      if (r.error) throw new Error(r.error.message ?? "Signing in didn't work. Try again.");
    } catch (e) {
      setError(messageOf(e));
      setBusy(null);
    }
  };
  const only = providers.data?.length === 1;
  return (
    <main className="grid min-h-dvh lg:grid-cols-[minmax(24rem,2fr)_3fr]">
      <div className="flex flex-col justify-center gap-6 px-7 py-12 sm:px-14">
        <Register className="size-14" />
        <div>
          <h1 className="text-5xl font-extrabold tracking-[-0.035em]">Galley</h1>
          <p className="mt-3 max-w-sm text-lg text-muted text-pretty">
            Write Typst documents together and see the finished page as you type.
          </p>
        </div>
        {error && <Notice>{error}</Notice>}
        {providers.error && <Notice>{messageOf(providers.error)}</Notice>}
        {providers.data?.length === 0 && (
          <Notice>No way to sign in is set up yet. The README lists the options.</Notice>
        )}
        <div className="flex min-h-11 flex-col items-start gap-2.5">
          {providers.data?.map((p) => (
            <Button
              key={p.id}
              look={only ? "primary" : "plain"}
              className={only ? "h-11 px-6 text-base" : "h-11 w-full max-w-72 text-base"}
              isDisabled={busy !== null}
              onPress={() => void start(p.id)}
            >
              {busy === p.id ? "Opening sign-in…" : only ? "Sign in" : `Continue with ${p.name}`}
            </Button>
          ))}
        </div>
      </div>
      <div
        aria-hidden="true"
        className="relative hidden overflow-hidden border-l border-line bg-surface lg:block"
      >
        <pre className="absolute top-[14%] left-[7%] font-mono text-[15px] leading-[2.1] text-muted">
          <span className="text-(--code-function)">#set</span>
          {" text(size: 15pt)\n"}
          <span className="font-bold text-ink">= Heat in a rod</span>
          {"\nThe temperature follows\n"}
          <span className="text-(--code-math)">
            {"$ (partial u)/(partial t)\n  = alpha\n    (partial^2 u)/(partial x^2) $"}
          </span>
          {"\nwith "}
          <span className="text-(--code-math)">$alpha$</span>
          {" from @rod."}
        </pre>
        <div className="sheet picked absolute top-[20%] left-[46%] w-[58%]">
          <div className="paper">
            <img src="/sample.svg" alt="" className="block w-full" />
          </div>
        </div>
      </div>
    </main>
  );
}
