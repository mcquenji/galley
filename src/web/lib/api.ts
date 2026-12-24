import { QueryClient, queryOptions } from "@tanstack/react-query";
import type {
  Library,
  Me,
  Person,
  ProjectSummary,
  Settings,
  SignInProvider,
  VersionDetail,
  VersionInfo,
} from "../../shared/protocol";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function request(method: string, path: string, body?: unknown): Promise<Response> {
  let res: Response;
  const raw = body instanceof Blob || body instanceof Uint8Array;
  try {
    res = await fetch(`/api${path}`, {
      method,
      ...(body === undefined
        ? {}
        : raw
          ? { body: body as Blob }
          : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
    });
  } catch {
    throw new ApiError(0, "Galley can't be reached. Check your connection.");
  }
  if (res.ok) return res;
  const data = (await res.json().catch(() => null)) as { error?: string } | null;
  throw new ApiError(
    res.status,
    data?.error ?? `The server answered with an error (${res.status}).`,
  );
}
const json = async <T>(method: string, path: string, body?: unknown) =>
  (await (await request(method, path, body)).json()) as T;

export const api = {
  get: <T>(path: string) => json<T>("GET", path),
  post: <T = { ok: true }>(path: string, body: unknown = {}) => json<T>("POST", path, body),
  put: <T = { ok: true }>(path: string, body: unknown) => json<T>("PUT", path, body),
  patch: (path: string, body: unknown) => json<{ ok: true }>("PATCH", path, body),
  delete: (path: string, body?: unknown) => json<{ ok: true }>("DELETE", path, body),
};

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      retry: (n, e) => !(e instanceof ApiError && e.status >= 400) && n < 2,
    },
  },
});

/** The signed-in user, or null. Being turned away (403) stays an error. */
export const meQuery = queryOptions({
  queryKey: ["me"],
  queryFn: async () => {
    try {
      return await api.get<Me>("/me");
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return null;
      throw e;
    }
  },
  staleTime: 5 * 60_000,
});
export const providersQuery = queryOptions({
  queryKey: ["sign-in-providers"],
  queryFn: () => api.get<SignInProvider[]>("/sign-in-providers"),
  staleTime: Number.POSITIVE_INFINITY,
});
export const settingsQuery = queryOptions({
  queryKey: ["settings"],
  queryFn: () => api.get<Settings>("/settings"),
  staleTime: 5 * 60_000,
});
export const libraryQuery = queryOptions({
  queryKey: ["library"],
  queryFn: () => api.get<Library>("/library"),
  refetchOnWindowFocus: true,
});
export const projectQuery = (id: string) =>
  queryOptions({
    queryKey: ["project", id],
    queryFn: () => api.get<ProjectSummary>(`/projects/${id}`),
  });
export interface Sharing {
  owner: Person;
  members: (Person & { role: "editor" | "viewer" })[];
  links: { role: "editor" | "viewer"; token: string }[];
  /** Whether people can be found by a part of their name. */
  searchable: boolean;
}
export const sharingQuery = (id: string) =>
  queryOptions({
    queryKey: ["sharing", id],
    queryFn: () => api.get<Sharing>(`/projects/${id}/sharing`),
  });
export const versionsQuery = (id: string) =>
  queryOptions({
    queryKey: ["versions", id],
    queryFn: () => api.get<VersionInfo[]>(`/projects/${id}/versions`),
  });
export const versionQuery = (id: string, version: string) =>
  queryOptions({
    queryKey: ["version", id, version],
    queryFn: () => api.get<VersionDetail>(`/projects/${id}/versions/${version}`),
    staleTime: Number.POSITIVE_INFINITY,
  });

/** Fetches an export and saves it under the name the server gave it. */
export async function download(path: string) {
  const res = await request("GET", path);
  const header = res.headers.get("content-disposition") ?? "";
  const encoded = /filename\*=UTF-8''([^;]+)/.exec(header)?.[1];
  const name = encoded ? decodeURIComponent(encoded) : "document";
  saveAs(await res.blob(), name);
  return name;
}

export function saveAs(data: Blob, name: string) {
  const url = URL.createObjectURL(data);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const messageOf = (e: unknown) =>
  e instanceof Error ? e.message : "Something went wrong. Try again.";
