import { oauthProviderClient } from "@better-auth/oauth-provider/client";
import { createAuthClient } from "better-auth/react";

// The OAuth provider client carries an agent's pending authorization through
// sign-in, so connecting an agent resumes at the consent screen.
export const authClient = createAuthClient({
  basePath: "/api/auth",
  plugins: [oauthProviderClient()],
});

/** Only paths of this app, so a crafted link cannot send people elsewhere. */
export const safePath = (p: string | null | undefined) => (p && /^\/(?![/\\])/.test(p) ? p : "/");

export const signIn = (provider: string, next = "/") =>
  authClient.signIn.social({
    provider,
    callbackURL: safePath(next),
    errorCallbackURL: "/sign-in",
  });

export async function signOut() {
  await authClient.signOut();
  window.location.href = "/sign-in";
}
