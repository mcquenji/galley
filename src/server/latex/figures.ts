import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { callOf, diagramSource, importOf } from "../../shared/diagrams.js";
import { baseName, dirName, extension, isDiagramPath, resolvePath } from "../../shared/doc.js";
import { becomesPdf, graphicFolders, graphicOf, sourceOfGraphic } from "../../shared/figures.js";
import { referencesIn } from "../../shared/latex.js";
import { CompileError, type CompileOptions } from "../tools/runner.js";
import type { TypstCli } from "../typst/cli.js";
import type { Problem } from "./log.js";

/** The pictures that a document needs and that had to be drawn first. */
export interface Drawn {
  /** Where they are, in the same folders as in the project. Null if there are none. */
  dir: string | null;
  /** Their paths in the project. */
  files: string[];
  problems: Problem[];
  /** What LaTeX will say about the ones that failed, which would only distract. */
  isKnown: (message: string) => boolean;
}

export const NO_FIGURES: Drawn = {
  dir: null,
  files: [],
  problems: [],
  isKnown: () => false,
};

/** More would keep other documents waiting. */
const PARALLEL = 2;
/** Lines have a width of their own, which would be cut off at the edge. The font is LaTeX's. */
const PAGE = `#set page(width: auto, height: auto, margin: 1pt, fill: none)
#set text(font: "New Computer Modern")
`;
const SOURCES = ["tex", "sty", "cls", "ltx"];

/**
 * LaTeX reads PDF, PNG and JPEG. Everything else that Galley can edit is drawn
 * by Typst: figures, diagrams and SVG. One folder for each document, which
 * keeps the results until their source changes.
 */
export class FigureFolder {
  private readonly failures = new Map<string, Problem[]>();

  constructor(
    private readonly typst: TypstCli,
    private readonly dir: string,
  ) {}

  /** Draws what is new. Must not be called from inside of a slot of the runner. */
  async prepare(o: Pick<CompileOptions, "root" | "main" | "hasFonts">): Promise<Drawn> {
    const all = (await readdir(o.root, { recursive: true, withFileTypes: true }))
      .filter((e) => e.isFile() && !e.name.startsWith(".galley-"))
      .map((e) => path.relative(o.root, path.join(e.parentPath, e.name)));
    if (!all.some(becomesPdf)) return NO_FIGURES;
    const paths = new Set(all);
    const read = (p: string) => readFile(path.join(o.root, p), "utf8").catch(() => "");
    const mainText = await read(o.main);
    const folders = graphicFolders(o.main, mainText);
    const isExplicit = (written: string) => /^\.\.?\//.test(written);
    const hasExplicit = referencesIn(mainText).some(
      (r) => r.command === "graphicspath" && isExplicit(r.path),
    );

    /** By where the PDF has to be. */
    const wanted = new Map<string, { source: string; explicit: boolean }>();
    const problems: Problem[] = [];
    const missing = new Map<string, Set<string>>();
    let hasUnreadable = false;
    for (const file of all.filter((p) => SOURCES.includes(extension(p)))) {
      const text = await read(file);
      for (const ref of referencesIn(text)) {
        if (ref.command !== "includegraphics") continue;
        for (const folder of folders) {
          const target = resolvePath(folder, ref.path);
          if (!target) continue;
          if (paths.has(target) && becomesPdf(target)) {
            hasUnreadable = true;
            problems.push({
              path: file,
              line: text.slice(0, ref.from).split("\n").length - 1,
              severity: "error",
              message: `LaTeX can't read .${extension(target)} files. Write "${graphicOf(ref.path)}" instead, and Galley makes it from this one.`,
            });
            break;
          }
          const source = sourceOfGraphic(target, paths);
          if (!source) {
            if (paths.has(target)) break;
            continue;
          }
          const pdf = graphicOf(source);
          // TeX looks for these at this very place, and nowhere else.
          const explicit =
            hasExplicit || isExplicit(ref.path) || Boolean(wanted.get(pdf)?.explicit);
          wanted.set(pdf, { source, explicit });
          missing.set(source, (missing.get(source) ?? new Set()).add(ref.path));
          break;
        }
      }
    }

    // What a Typst figure reads is not known, so it is drawn again if anything else changed.
    const around = createHash("sha256").update(String(o.hasFonts));
    if ([...wanted.values()].some((w) => extension(w.source) === "typ"))
      for (const p of all.sort()) {
        if (SOURCES.includes(extension(p)) || wanted.has(p)) continue;
        const s = await stat(path.join(o.root, p)).catch(() => null);
        around.update(`${p}\0${s?.size}\0${s?.mtimeMs}\0`);
      }
    const surroundings = around.digest("hex");

    const cache = path.join(this.dir, "cache");
    const tree = path.join(this.dir, "tree");
    await mkdir(cache, { recursive: true });
    const keys = new Set<string>();
    const failed = new Set<string>();
    const files: string[] = [];
    const queue = [...wanted];
    const work = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const [pdf, { source, explicit }] = next;
        const key = createHash("sha256")
          .update(source)
          .update(extension(source) === "typ" ? surroundings : "")
          .update(await readFile(path.join(o.root, source)).catch(() => ""))
          .digest("hex");
        keys.add(key);
        const kept = path.join(cache, `${key}.pdf`);
        if (!existsSync(kept) && !this.failures.has(key)) {
          try {
            await writeFile(`${kept}.part`, await this.draw(source, o));
            await rename(`${kept}.part`, kept);
          } catch (e) {
            if (!(e instanceof CompileError)) throw e;
            this.failures.set(key, problemsOf(e.message, source));
          }
        }
        const why = this.failures.get(key);
        if (why) {
          failed.add(source);
          problems.push(...why);
          await rm(path.join(tree, pdf), { force: true });
          continue;
        }
        files.push(pdf);
        await place(kept, path.join(tree, pdf));
        if (explicit) await place(kept, path.join(o.root, pdf));
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, work));

    for (const key of this.failures.keys()) if (!keys.has(key)) this.failures.delete(key);
    for (const f of await readdir(cache))
      if (!keys.has(f.replace(/\.pdf.*$/, ""))) await rm(path.join(cache, f), { force: true });
    for (const e of await readdir(tree, { recursive: true, withFileTypes: true }).catch(() => []))
      if (e.isFile()) {
        const full = path.join(e.parentPath, e.name);
        if (!wanted.has(path.relative(tree, full))) await rm(full, { force: true });
      }

    const names = [...failed].flatMap((s) => [...(missing.get(s) ?? [])]);
    return {
      dir: files.length ? tree : null,
      files: files.sort(),
      problems,
      isKnown: (message) => {
        const file = /^(?:[\w.-]+: )?File [`'"](.+?)' not found/.exec(message)?.[1];
        if (file)
          return names.some((n) => n.replace(/\.pdf$/i, "") === file.replace(/\.pdf$/i, ""));
        return hasUnreadable && /graphics extension|BoundingBox/i.test(message);
      },
    };
  }

  /** A drawn picture, by its path in the project. */
  file = (pdf: string) => path.join(this.dir, "tree", pdf);

  private async draw(source: string, o: Pick<CompileOptions, "root" | "hasFonts">) {
    const name = baseName(source);
    const main = path.join(dirName(source), `.galley-${randomUUID()}.typ`);
    const file = path.join(o.root, main);
    const diagram = isDiagramPath(source) ? undefined : diagramSource(source);
    const quoted = name.replace(/["\\]/g, "\\$&");
    const code = diagram
      ? `${importOf(diagram)}\n${PAGE}#${callOf(diagram, quoted)}`
      : `${PAGE}#${extension(source) === "typ" ? "include" : "image"}${extension(source) === "typ" ? ` "${quoted}"` : `("${quoted}")`}`;
    try {
      await writeFile(file, code, { flag: "wx" });
      const { files } = await this.typst.compile("pdf", { ...o, main });
      if (!files[0]) throw new CompileError("Typst drew nothing.");
      return files[0];
    } finally {
      await rm(file, { force: true });
    }
  }
}

/** Replaced as a whole, as LaTeX may be reading it. */
async function place(from: string, to: string) {
  const [now, next] = await Promise.all([readFile(to).catch(() => null), readFile(from)]);
  if (now?.equals(next)) return;
  await mkdir(path.dirname(to), { recursive: true });
  const part = path.join(path.dirname(to), `.galley-${randomUUID()}`);
  await copyFile(from, part);
  await rename(part, to);
}

/** Typst's messages, for the figure that is meant and not for the code that draws it. */
export function problemsOf(messages: string, source: string): Problem[] {
  const found = [...messages.matchAll(/^(.+?):(\d+):\d+: error: (.+)$/gm)].map(
    ([, file = "", line, message = ""]): Problem => {
      const isOwn = !file.includes(".galley-") && !file.startsWith("@") && !file.startsWith("/");
      return {
        path: isOwn ? file : source,
        line: isOwn ? Number(line) - 1 : 0,
        severity: "error",
        message,
      };
    },
  );
  return found.length ? found : [{ path: source, line: 0, severity: "error", message: messages }];
}
