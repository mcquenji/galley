import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { WebSocket } from "ws";
import { createLogger } from "../logger.js";
import type { Build, BuildOptions, LatexCli } from "./cli.js";
import { NO_FIGURES } from "./figures.js";
import { LivePreview } from "./live.js";

let dir = "";
beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "galley-live-"));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

/** A preview whose runs end when the test says so. */
function preview(name: string) {
  const runs: { o: BuildOptions; end: (b: Build) => void; fail: (e: Error) => void }[] = [];
  const latex = {
    runner: { slot: (fn: () => unknown) => fn() },
    figures: () => ({ prepare: async () => NO_FIGURES }),
    build: (o: BuildOptions) =>
      new Promise<Build>((end, fail) => {
        runs.push({ o, end, fail });
      }),
  } as unknown as LatexCli;
  const shown: string[] = [];
  const out = path.join(dir, name);
  const live = new LivePreview({
    latex,
    root: dir,
    out,
    log: createLogger("silent"),
    onProblems: (problems) => shown.push(problems.map((p) => p.message).join()),
    onState: () => {},
    onSource: () => {},
  });
  const run = (n: number) =>
    expect
      .poll(() => runs[n])
      .toBeDefined()
      .then(() => runs[n] as (typeof runs)[number]);
  return { live, run, shown, out };
}
const problem = (message: string) => ({ path: "x", line: 0, severity: "error" as const, message });

test("a document that is no longer the chosen one is not shown", async () => {
  const { live, run, shown } = preview("main");
  live.request({ main: "a.tex", hasFonts: false });
  const a = await run(0);
  live.request({ main: "b.tex", hasFonts: false });
  a.end({ pdf: null, problems: [problem("from a")] });
  const b = await run(1);
  expect(b.o.main).toBe("b.tex");
  b.end({ pdf: null, problems: [problem("from b")] });
  await expect.poll(() => shown).toEqual(["from b"]);
  await live.stop();
});

test("someone who joins doesn't get the pages of the document before", async () => {
  const { live, run, out } = preview("joining");
  const join = () => {
    const got: string[] = [];
    const ws = { on: () => {}, close: () => {}, send: (d: Buffer) => got.push(d.toString()) };
    live.attach(ws as unknown as WebSocket, "someone");
    return got;
  };
  live.request({ main: "a.tex", hasFonts: false });
  const a = await run(0);
  await writeFile(path.join(out, "a.pdf"), "pages of a");
  a.end({ pdf: path.join(out, "a.pdf"), problems: [] });
  await expect.poll(join).toEqual(["pages of a"]);
  live.request({ main: "b.tex", hasFonts: false });
  expect(join()).toEqual([]);
  (await run(1)).end({ pdf: null, problems: [] });
  await live.stop();
});

test("nothing is left of a run that was stopped", async () => {
  const { live, run, shown, out } = preview("stopped");
  live.request({ main: "a.tex", hasFonts: false });
  const a = await run(0);
  await live.stop();
  await writeFile(path.join(out, "main.log"), "still writing");
  a.fail(new Error("the folder is gone"));
  await expect.poll(() => existsSync(out)).toBe(false);
  expect(shown).toEqual([]);
});
