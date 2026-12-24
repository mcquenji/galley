import "./styles.css";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
  RouterProvider,
  redirect,
} from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ApiError, meQuery, queryClient } from "./lib/api";
import { Failure } from "./pages/Failure";
import { Library } from "./pages/Library";
import { SignIn } from "./pages/SignIn";
import { Toasts } from "./ui/controls";

const root = createRootRoute({
  component: () => (
    <>
      <Outlet />
      <Toasts />
    </>
  ),
  errorComponent: Failure,
  notFoundComponent: () => (
    <Failure error={new ApiError(404, "There is no page at this address.")} />
  ),
});

/** Everything except signing in and approving an app needs a user. */
const app = createRoute({
  getParentRoute: () => root,
  id: "app",
  beforeLoad: async ({ location }) => {
    const me = await queryClient.fetchQuery(meQuery);
    if (!me) throw redirect({ to: "/sign-in", search: { next: location.href } });
    return { me };
  },
});
const folderSearch = (s: Record<string, unknown>) => ({
  ...(typeof s.folder === "string" ? { folder: s.folder } : {}),
  ...(s.view === "templates" || s.view === "trash" || s.view === "shared"
    ? { view: s.view as "templates" | "trash" | "shared" }
    : {}),
});
const library = createRoute({
  getParentRoute: () => app,
  path: "/",
  validateSearch: folderSearch,
  component: Library,
});
const editor = createRoute({
  getParentRoute: () => app,
  path: "/p/$id",
  component: lazyRouteComponent(() => import("./pages/Editor"), "EditorPage"),
});
const history = createRoute({
  getParentRoute: () => app,
  path: "/p/$id/history",
  validateSearch: (s: Record<string, unknown>) =>
    typeof s.version === "string" ? { version: s.version } : {},
  component: lazyRouteComponent(() => import("./pages/History"), "HistoryPage"),
});
const join = createRoute({
  getParentRoute: () => app,
  path: "/join/$token",
  component: lazyRouteComponent(() => import("./pages/Join"), "Join"),
});
const connect = createRoute({
  getParentRoute: () => app,
  path: "/connect",
  component: lazyRouteComponent(() => import("./pages/Connect"), "Connect"),
});
const consent = createRoute({
  getParentRoute: () => root,
  path: "/consent",
  component: lazyRouteComponent(() => import("./pages/Consent"), "Consent"),
});
const signIn = createRoute({
  getParentRoute: () => root,
  path: "/sign-in",
  validateSearch: (s: Record<string, unknown>) => s as { next?: string; error?: string },
  component: SignIn,
});

const router = createRouter({
  routeTree: root.addChildren([
    app.addChildren([library, editor, history, join, connect]),
    consent,
    signIn,
  ]),
  defaultPreload: "intent",
  defaultErrorComponent: Failure,
});
declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

// A file that misses its target would open in place of Galley.
window.addEventListener("dragover", (e) => {
  if (e.defaultPrevented || !e.dataTransfer?.types.includes("Files")) return;
  // The source takes files without saying so beforehand.
  if ((e.target as Element).closest?.("[contenteditable=true], input")) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "none";
});

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
