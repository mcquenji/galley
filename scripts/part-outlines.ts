/**
 * Writes src/web/figure/outlines.json: what the components of zap look like,
 * as drawn by zap, for the palette and for the sketch under the pointer.
 *
 *   npx tsx scripts/part-outlines.ts
 */
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { figuresIn, PACKAGES, readFigure } from "../src/web/figure/figure";
import { PARTS } from "../src/web/figure/parts";
import { drawingSource, type Geometry, type Path } from "../src/web/figure/probe";

const run = promisify(execFile);
const dir = await mkdtemp(join(tmpdir(), "outlines-"));
const out: Record<string, { paths: Path[]; reach?: number; pins?: Record<string, number[]> }> = {};
const two = (n: number) => Number(n.toFixed(2)) || 0;

for (const p of PARTS) {
  const places = p.two ? "(-2, 0), (2, 0)" : "(0, 0)";
  const src = `#import "@preview/zap:${PACKAGES.zap.version}"\n#zap.circuit({\n  import zap: *\n  ${p.fn}("x", ${places})\n})`;
  const [found] = figuresIn(src);
  const figure = found && readFigure(src.slice(found.from, found.to), found.source);
  if (!figure) throw new Error(p.fn);
  const file = join(dir, `${p.fn}.typ`);
  const before = src.slice(0, found.from);
  await writeFile(
    file,
    drawingSource({
      figure,
      before,
      coords: () => [],
      terminals: { x: p.pins ?? [] },
      probe: true,
    }),
  );
  await run(".tools/typst", ["compile", file, `${file}.svg`]);
  const svg = await readFile(`${file}.svg`, "utf8");
  const json = [...svg.matchAll(/xlink:href="galley:([^"]*)"/g)]
    .map((m) => m[1])
    .join("")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&");
  const g = JSON.parse(json) as Geometry;
  let reach = 0;
  const paths = (g.items["0"]?.paths ?? []).filter(([[x, y], closed, segments]) => {
    const all = [[x, y], ...segments.flatMap((s) => s.slice(1) as number[][])];
    const [xs, ys] = [all.map((q) => q[0] ?? 0), all.map((q) => q[1] ?? 0)];
    const lead = p.two && !closed && Math.max(...xs.map(Math.abs)) === 2;
    if (lead) reach = Math.max(reach, Math.min(...xs.map(Math.abs)));
    // Text only leaves its box behind.
    const small = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys)) < 0.3;
    return !lead && !(p.text && closed && small && segments.every((s) => s[0] === "l"));
  });
  const pins = Object.entries(g.terminals.x ?? {});
  out[p.fn] = {
    paths: paths.map(([s, closed, segments]) => [
      [two(s[0]), two(s[1])],
      closed,
      segments.map(([k, ...q]) => [k, ...q.map((a): [number, number] => [two(a[0]), two(a[1])])]),
    ]),
    ...(p.two ? { reach: two(reach) } : {}),
    ...(pins.length ? { pins: Object.fromEntries(pins.map(([n, a]) => [n, a.map(two)])) } : {}),
  };
  console.log(p.fn, paths.length, reach, pins.map(([n]) => n).join(" "));
}
await writeFile("src/web/figure/outlines.json", `${JSON.stringify(out)}\n`);
await rm(dir, { recursive: true });
