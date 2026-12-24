import { mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import type { WebSocket } from "ws";
import { titleOf } from "../../shared/latex.js";
import type { Logger } from "../logger.js";
import { CompileError } from "../tools/runner.js";
import type { LatexCli } from "./cli.js";
import type { FigureFolder } from "./figures.js";
import type { Problem } from "./log.js";
import { placeOf, sourceAt } from "./synctex.js";

export interface LiveOptions {
  latex: LatexCli;
  /** The working copy of the project. */
  root: string;
  /** For what TeX writes. Kept between runs, and removed at the end. */
  out: string;
  log: Logger;
  onProblems(problems: Problem[]): void;
  /** `hasPages` is false until the first run that produced some. */
  onState(state: BuildState): void;
  /** Someone clicked on a page. */
  onSource(connection: string, at: { path: string; line: number; word: string }): void;
}
export interface BuildState {
  hasPages: boolean;
  running: boolean;
  /** The pages are from before the last mistake. */
  outdated: boolean;
}
export interface Target {
  main: string;
  hasFonts: boolean;
}

const RETRY_MS = 3_000;

/** Compiles an open project whenever it has changed, and shows the pages to everyone. */
export class LivePreview {
  private readonly viewers = new Map<WebSocket, string>();
  private wanted: Target | null = null;
  private current: Target | null = null;
  private running = false;
  private stopped = false;
  private file: string | null = null;
  private pages: Buffer | null = null;
  private outdated = false;
  private timer: NodeJS.Timeout | undefined;

  private readonly figures: FigureFolder;

  constructor(private readonly o: LiveOptions) {
    this.figures = o.latex.figures(`${o.out}-figures`);
  }

  /** Compiles now, or right after the run that is under way. */
  request(target: Target) {
    this.wanted = target;
    if (!this.running && !this.stopped) void this.run();
  }

  private async run() {
    this.running = true;
    clearTimeout(this.timer);
    try {
      while (this.wanted && !this.stopped) {
        const target = this.wanted;
        this.wanted = null;
        this.tell();
        try {
          await this.once(target);
        } catch (err) {
          if (err instanceof CompileError)
            this.failed([{ path: target.main, line: 0, severity: "error", message: err.message }]);
          else {
            // The server has too much to do, or a file was just being replaced.
            this.o.log.warn({ err }, "compiling the preview failed, trying again");
            this.wanted ??= target;
            this.timer = setTimeout(() => void this.run(), RETRY_MS);
            return;
          }
        }
      }
    } finally {
      this.running = false;
      if (!this.stopped) this.tell();
    }
  }

  private async once(target: Target) {
    const { latex, root, out } = this.o;
    if (this.current && this.current.main !== target.main)
      await rm(out, { recursive: true, force: true });
    this.current = target;
    await mkdir(out, { recursive: true });
    const figures = await this.figures.prepare({ ...target, root });
    const { pdf, problems } = await latex.runner.slot(() =>
      latex.build({ ...target, root, out, figures }),
    );
    if (this.stopped) return this.clean();
    if (!pdf) {
      // Half-written auxiliary files would break the next run, too.
      await rm(out, { recursive: true, force: true });
      return this.failed(problems);
    }
    this.file = pdf;
    this.outdated = false;
    const pages = await readFile(pdf);
    const same = this.pages?.equals(pages);
    this.pages = pages;
    this.o.onProblems(problems);
    if (!same) for (const ws of this.viewers.keys()) ws.send(pages);
  }

  private failed(problems: Problem[]) {
    this.file = null;
    this.outdated = true;
    this.o.onProblems(problems);
  }

  private tell() {
    this.o.onState({
      hasPages: this.pages !== null,
      running: this.running,
      outdated: this.outdated,
    });
  }

  /** Someone opened the preview. */
  attach(ws: WebSocket, connection: string) {
    this.viewers.set(ws, connection);
    if (this.pages) ws.send(this.pages);
    let asking = false;
    ws.on("message", (data, isBinary) => {
      if (isBinary || asking) return;
      asking = true;
      void this.clicked(connection, data.toString())
        .catch((err) => this.o.log.debug({ err }, "no source for this place"))
        .finally(() => {
          asking = false;
        });
    });
    const gone = () => this.viewers.delete(ws);
    ws.on("close", gone);
    ws.on("error", () => ws.close());
  }

  private async clicked(connection: string, message: string) {
    if (message.length > 1_000 || !this.file) return;
    const m = JSON.parse(message) as Record<string, unknown>;
    const [page, x, y] = [m.page, m.x, m.y].map(Number);
    if (!page || !Number.isInteger(page) || !Number.isFinite(x) || !Number.isFinite(y)) return;
    const at = { page, x: x ?? 0, y: y ?? 0 };
    const place = await sourceAt(this.o.latex, { pdf: this.file, root: this.o.root }, at);
    if (place)
      this.o.onSource(connection, { ...place, word: typeof m.word === "string" ? m.word : "" });
  }

  /** Scrolls the preview of one person to a place in the source. */
  async reveal(connection: string, file: string, line: number) {
    const { root, latex } = this.o;
    if (!this.file) return;
    const place = await placeOf(latex, { pdf: this.file, root }, file, line);
    if (!place) return;
    for (const [ws, c] of this.viewers) if (c === connection) ws.send(JSON.stringify(place));
  }

  /** The first page as a picture. Null if there is none that is up to date. */
  async picture(ppi: number) {
    if (!this.file || !this.current || this.running) return null;
    const { latex } = this.o;
    const pdf = this.file;
    const source = path.join(this.o.root, this.current.main);
    return latex.runner.slot(async () => ({
      files: await latex.draw("png", pdf, [[1, 1]], ppi),
      title: (await latex.info(pdf)).title ?? titleOf(await readFile(source, "utf8")),
    }));
  }

  async stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    for (const ws of this.viewers.keys()) ws.close(1012, "restarting");
    this.viewers.clear();
    await this.clean();
  }

  private async clean() {
    for (const dir of [this.o.out, `${this.o.out}-figures`])
      await rm(dir, { recursive: true, force: true });
  }
}
