import { useQuery } from "@tanstack/react-query";
import { Navigate, useParams } from "@tanstack/react-router";
import { api } from "../lib/api";
import { Register } from "../ui/controls";
import { Failure } from "./Failure";

/** Opens a shared link: joins the project, then shows it. */
export function Join() {
  const { token } = useParams({ from: "/app/join/$token" });
  const q = useQuery({
    queryKey: ["join", token],
    queryFn: () => api.post<{ id: string }>("/join", { token }),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
  if (q.error) return <Failure error={q.error} />;
  if (q.data) return <Navigate to="/p/$id" params={{ id: q.data.id }} replace />;
  return (
    <main className="grid min-h-dvh place-items-center">
      <Register state="working" className="size-12" />
      <span className="sr-only">Opening the project</span>
    </main>
  );
}
