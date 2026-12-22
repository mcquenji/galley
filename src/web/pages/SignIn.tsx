import { useSearch } from "@tanstack/react-router";
import { useState } from "react";
import { messageOf } from "../lib/api";
import { signIn } from "../lib/auth";
import { Button, Notice, Register } from "../ui/controls";

const ERRORS: Record<string, string> = {
  missing_role: "Your account isn't in the group that can use Galley. Ask the admin for access.",
  access_revoked: "Your sign-in is no longer valid. Sign in again.",
};

/** The sign-in page. The sheet beside it is set in the source shown on it. */
export function SignIn() {
  const search = useSearch({ from: "/sign-in" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(
    search.error ? (ERRORS[search.error] ?? "Signing in didn't work. Try again.") : null,
  );
  // An app's connection request arrives here with its parameters; the auth
  // client carries them along, so signing in continues at the consent page.
  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await signIn(search.next);
      if (r.error) throw new Error(r.error.message ?? "Signing in didn't work. Try again.");
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };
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
        <Button
          look="primary"
          className="h-11 self-start px-6 text-base"
          isDisabled={busy}
          onPress={() => void start()}
        >
          {busy ? "Opening sign-in…" : "Sign in"}
        </Button>
      </div>
      <div
        aria-hidden="true"
        className="relative hidden overflow-hidden border-l border-line bg-surface lg:block"
      >
        <pre className="absolute top-[14%] left-[7%] font-mono text-[15px] leading-[2.1] text-muted">
          <span className="text-(--code-function)">#set</span>
          {" page(columns: 2)\n"}
          <span className="font-bold text-ink">= Heat in a rod</span>
          {"\nThe temperature follows\n"}
          <span className="text-(--code-math)">
            {"$ (partial u)/(partial t)\n  = alpha\n    (partial^2 u)/(partial x^2) $"}
          </span>
          {"\nwith "}
          <span className="text-(--code-math)">$alpha$</span>
          {" from @fig:rod."}
        </pre>
        <div className="sheet picked absolute top-[20%] left-[46%] w-[58%]">
          <div className="paper aspect-[1/1.414] p-[9%] text-[#111] [font-family:'Libertinus_Serif',Georgia,serif]">
            <p className="text-[clamp(1.2rem,2.1vw,2rem)] font-bold">Heat in a rod</p>
            <p className="mt-3 text-[clamp(0.9rem,1.25vw,1.2rem)]">The temperature follows</p>
            <math display="block" className="my-6 text-[clamp(1.1rem,1.8vw,1.7rem)]">
              <mfrac>
                <mrow>
                  <mi>∂</mi>
                  <mi>u</mi>
                </mrow>
                <mrow>
                  <mi>∂</mi>
                  <mi>t</mi>
                </mrow>
              </mfrac>
              <mo>=</mo>
              <mi>α</mi>
              <mfrac>
                <mrow>
                  <msup>
                    <mi>∂</mi>
                    <mn>2</mn>
                  </msup>
                  <mi>u</mi>
                </mrow>
                <mrow>
                  <mi>∂</mi>
                  <msup>
                    <mi>x</mi>
                    <mn>2</mn>
                  </msup>
                </mrow>
              </mfrac>
            </math>
            <p className="text-[clamp(0.9rem,1.25vw,1.2rem)]">
              with <i>α</i> from Figure 1.
            </p>
          </div>
        </div>
      </div>
    </main>
  );
}
