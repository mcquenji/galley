import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { UserError } from "../errors.js";
import { offlineFile, offlineFilter } from "./offline.js";

export interface ToolPaths {
  toolsDir: string;
  dataDir: string;
}

/** What the tools get to see. The server's own environment holds secrets. */
export function toolEnv(paths: ToolPaths): NodeJS.ProcessEnv {
  return {
    PATH: "/usr/local/bin:/usr/bin:/bin",
    LANG: "C.UTF-8",
    HOME: path.join(paths.dataDir, "home"),
    XDG_CACHE_HOME: path.join(paths.dataDir, "cache"),
    XDG_DATA_HOME: path.join(paths.dataDir, "home"),
    XDG_CONFIG_HOME: path.join(paths.dataDir, "home"),
  };
}

/** No single file that a tool writes gets larger than this, and no result as a whole. */
export const MAX_OUTPUT = 512 * 1024 * 1024;

/**
 * Starts a tool with hard limits from the kernel, so one document cannot take
 * the server's memory or disk. If memory gets tight anyway, the kernel ends
 * these processes before the server.
 */
export function limited(tool: string, args: string[], maxMb: number): [string, string[]] {
  const limits = [`--data=${maxMb * 1024 * 1024}`, `--fsize=${MAX_OUTPUT}`, "--core=0"];
  return ["choom", ["-n", "800", "--", "prlimit", ...limits, tool, ...args]];
}

export type ExportFormat = "pdf" | "png" | "svg";

export class CompileError extends Error {
  override name = "CompileError";
}

export interface CompileOptions {
  root: string;
  /** Relative to the root. */
  main: string;
  hasFonts: boolean;
  /** Page selection, such as "1" or "2-4". */
  pages?: string;
  ppi?: number;
}

export interface Compiled {
  /** One file per page (PNG, SVG) in page order, or a single PDF. */
  files: Buffer[];
  warnings: string;
}

export interface Rendered extends Compiled {
  title: string | null;
  /** How many pages it has, or how many of them were asked for. */
  pages: number | null;
  /** What went wrong, although there is a result. */
  errors: string;
  /** Pictures that had to be drawn for it, by their path in the project. */
  figures?: Map<string, Uint8Array>;
}

/** Turns the main file of a project into pages. */
export interface Engine {
  compile(format: ExportFormat, o: CompileOptions): Promise<Compiled>;
  /** The same, with what is known about the document. */
  render(format: ExportFormat, o: CompileOptions & { maxPictures?: number }): Promise<Rendered>;
}

export const TOO_LARGE = "The result is larger than 512 MB. Export fewer pages at a time.";
const MAX_PARALLEL = 3;
const MAX_WAITING = 30;

export async function folderSize(dir: string) {
  const names = await readdir(dir, { recursive: true }).catch(() => []);
  const sizes = names.map((n) =>
    stat(path.join(dir, n)).then(
      (s) => s.size,
      () => 0,
    ),
  );
  return (await Promise.all(sizes)).reduce((a, b) => a + b, 0);
}

export interface ExecOptions {
  cwd: string;
  env: NodeJS.ProcessEnv;
  maxMb: number;
  timeoutMs: number;
  /** The folder it writes to, which may not grow too large. */
  out?: string;
  stdin?: string;
}
export interface Executed {
  code: number | null;
  stdout: string;
  stderr: string;
  /** Why it was stopped, or empty. */
  stopped: string;
}

const MAX_TEXT = 4 * 1024 * 1024;

/** Runs compilers for all projects, a few at a time. */
export class Runner {
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(readonly paths: ToolPaths) {}

  async init() {
    for (const dir of ["home", "cache", "work", "tmp"])
      await mkdir(path.join(this.paths.dataDir, dir), { recursive: true });
    await writeFile(offlineFile(this.paths), offlineFilter());
  }

  tempDir() {
    return mkdtemp(path.join(this.paths.dataDir, "tmp", "t-"));
  }

  async slot<T>(fn: () => Promise<T>): Promise<T> {
    if (this.waiting.length >= MAX_WAITING)
      throw new UserError(503, "Many documents are being compiled right now. Try again shortly.");
    if (this.running >= MAX_PARALLEL) await new Promise<void>((r) => this.waiting.push(r));
    this.running++;
    try {
      return await fn();
    } finally {
      this.running--;
      this.waiting.shift()?.();
    }
  }

  exec(tool: string, args: string[], o: ExecOptions) {
    return new Promise<Executed>((resolve, reject) => {
      const child = spawn(...limited(tool, args, o.maxMb), {
        cwd: o.cwd,
        env: o.env,
        stdio: [o.stdin === undefined ? "ignore" : "pipe", "pipe", "pipe"],
        // A group of its own, so that stopping it also stops what it has started.
        detached: true,
      });
      let stdout = "";
      let stderr = "";
      let stopped = "";
      const stop = (why: string) => {
        stopped ||= why;
        try {
          if (child.pid) process.kill(-child.pid, "SIGKILL");
        } catch {}
      };
      const timer = setTimeout(
        () =>
          stop(
            `Compiling took longer than ${o.timeoutMs > 60_000 ? `${o.timeoutMs / 60_000} minutes` : "a minute"} and was stopped.`,
          ),
        o.timeoutMs,
      );
      const watch = setInterval(() => {
        if (o.out) void folderSize(o.out).then((n) => n > MAX_OUTPUT && stop(TOO_LARGE));
      }, 500);
      const done = () => {
        clearTimeout(timer);
        clearInterval(watch);
      };
      child.stdout?.on("data", (d: Buffer) => {
        if (stdout.length < MAX_TEXT) stdout += d.toString();
      });
      child.stderr?.on("data", (d: Buffer) => {
        if (stderr.length < 64_000) stderr += d.toString();
      });
      child.on("error", (err) => {
        done();
        reject(err);
      });
      child.on("close", (code) => {
        done();
        resolve({ code, stdout, stderr, stopped });
      });
      child.stdin?.on("error", () => {});
      child.stdin?.end(o.stdin);
    });
  }
}
