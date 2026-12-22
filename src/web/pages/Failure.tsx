import { ApiError, messageOf } from "../lib/api";
import { signOut } from "../lib/auth";
import { Button, Register } from "../ui/controls";

/** A page that could not be shown, with a way on. */
export function Failure({ error }: { error: unknown }) {
  const status = error instanceof ApiError ? error.status : 0;
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-5 px-6">
      <Register state="error" className="size-12" />
      <h1 className="text-2xl font-bold text-balance">
        {status === 403
          ? "You can't get in here"
          : status === 404
            ? "Nothing here"
            : "This page didn't load"}
      </h1>
      <p className="text-muted">{messageOf(error)}</p>
      <div className="flex gap-2">
        {status === 403 ? (
          <Button onPress={() => void signOut()}>Use another account</Button>
        ) : (
          <>
            <Button look="primary" onPress={() => window.location.assign("/")}>
              Go to your documents
            </Button>
            {status !== 404 && <Button onPress={() => window.location.reload()}>Try again</Button>}
          </>
        )}
      </div>
    </main>
  );
}
