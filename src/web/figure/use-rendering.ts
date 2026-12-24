import { useCallback, useEffect, useRef, useState } from "react";
import type { Session, SessionState } from "../lib/session";
import { type Drawing, readDrawing } from "./probe";

/** Something for the server to draw. */
export interface Job<T> {
  /** Another key is another picture. */
  key: string;
  /** What the picture will be of. */
  of: T;
  /** The folder in which the code stands. */
  folder: string;
  /** Typst code. Each one is only tried if those before it do not compile. */
  sources: (() => string)[];
}
export interface Rendered<T> {
  /** The last one that worked, even if the code has changed since then. */
  drawing: Drawing | null;
  of: T | null;
  /** Why the current code could not be drawn, as Typst says it. */
  error: string | null;
  busy: boolean;
}

/** Keeps a picture of something that changes. One is drawn at a time, always of the latest code. */
export function useRendering<T>(
  session: Session,
  status: SessionState["status"],
  job: Job<T> | null,
): Rendered<T> {
  const [state, setState] = useState<Rendered<T>>({
    drawing: null,
    of: null,
    error: null,
    busy: true,
  });
  const live = useRef({ job, running: false, gone: false });
  live.current.job = job;

  const retry = useRef(() => {});
  const run = useCallback(async () => {
    const l = live.current;
    if (l.running) return;
    l.running = true;
    try {
      for (let done = ""; !l.gone; ) {
        const { job } = l;
        if (!job || job.key === done) break;
        done = job.key;
        setState((s) => ({ ...s, busy: true }));
        let svg: string | null = null;
        let error: string | null = null;
        for (const source of job.sources) {
          const r = await session.request("draw", { folder: job.folder, source: source() });
          if ("svg" in r) svg = r.svg;
          else error ??= r.error;
          if (svg || l.gone) break;
        }
        if (l.gone) break;
        if (svg === null) {
          setState((s) => ({ ...s, busy: false, error }));
          continue;
        }
        const { svg: clean, ...rest } = readDrawing(svg);
        const url = URL.createObjectURL(new Blob([clean], { type: "image/svg+xml" }));
        // Ready to be shown at once, so the picture does not flash.
        const image = new Image();
        image.src = url;
        await image.decode().catch(() => {});
        setState((s) => {
          const old = s.drawing?.url;
          if (old) window.setTimeout(() => URL.revokeObjectURL(old), 1_000);
          return { drawing: { ...rest, url }, of: job.of, error: null, busy: false };
        });
      }
    } catch (e) {
      // The picture of what was open before is still being drawn.
      if ((e as Error).message === "one drawing at a time") window.setTimeout(retry.current, 300);
      // Offline. Drawn as soon as the connection is back.
      else setState((s) => ({ ...s, busy: false }));
    } finally {
      l.running = false;
    }
  }, [session]);
  retry.current = () => void run();

  useEffect(() => {
    live.current.gone = false;
    return () => {
      live.current.gone = true;
    };
  }, []);
  const key = job?.key ?? null;
  useEffect(() => {
    if (key !== null && status === "online") void run();
  }, [key, status, run]);
  return state;
}

/** Typst's message without the place, which is in code nobody has seen. */
export function reason(message: string) {
  const first = message.split("\n").find((l) => l.includes("error:")) ?? message;
  return first.replace(/^.*?error:\s*/, "").slice(0, 300);
}
