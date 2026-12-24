/**
 * Renders the typing demo on the about page: site/demo/main.typ as it stands
 * after each word, as far as it compiles. Writes the pages that differ and
 * steps.json, which says from which character on each one is shown.
 *
 *   pnpm tools && npx tsx scripts/site-demo.ts
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = "site/demo";
const source = readFileSync(join(dir, "main.typ"), "utf8").trimEnd();
for (const f of readdirSync(dir)) if (f.endsWith(".svg")) rmSync(join(dir, f));

const steps: { from: number; page: string }[] = [];
let last = "";
const draft = join(dir, "draft.typ");
// Typing starts below the preamble.
for (let at = source.indexOf("= Heat"); at <= source.length; at++) {
  if (at < source.length && !/\s/.test(source[at] ?? "")) continue;
  writeFileSync(draft, source.slice(0, at));
  let svg: string;
  try {
    svg = execFileSync(".tools/typst", ["compile", "-f", "svg", draft, "-"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    continue;
  }
  if (svg === last) continue;
  last = svg;
  const page = `${String(steps.length).padStart(2, "0")}.svg`;
  writeFileSync(join(dir, page), svg);
  steps.push({ from: at, page });
}
rmSync(draft);
writeFileSync(join(dir, "steps.json"), `${JSON.stringify(steps)}\n`);
console.log(`${steps.length} pages`);
