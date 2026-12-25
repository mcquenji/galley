import { existsSync, statSync } from "node:fs";
import { cp, mkdir, open, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { programOf, titleOf } from "../../shared/latex.js";
import type { Logger } from "../logger.js";
import {
  type Compiled,
  CompileError,
  type CompileOptions,
  type Engine,
  type Executed,
  type ExportFormat,
  folderSize,
  MAX_OUTPUT,
  type Rendered,
  type Runner,
  TOO_LARGE,
  type ToolPaths,
} from "../tools/runner.js";
import { filterFile } from "../tools/syscalls.js";
import { checkPictures, type TypstCli } from "../typst/cli.js";
import { type Drawn, FigureFolder, NO_FIGURES } from "./figures.js";
import { describe, type Problem, readBibliographyLog, readLog } from "./log.js";

const TIMEOUT_MS = 120_000;
const MAX_MB = 4096;

/**
 * What every document may read besides its own project: the TeX installation,
 * fonts, and what programs need to start.
 */
const SYSTEM = [
  "/usr",
  "/etc/fonts",
  "/etc/texmf",
  "/etc/papersize",
  "/etc/paperspecs",
  "/etc/libpaper.d",
  "/etc/ld.so.cache",
  "/var/lib/texmf",
  "/var/cache/fontconfig",
  "/dev/urandom",
];
const READ = "read-file,read-dir,execute";
/** No links: the server reads the results without a sandbox, and would follow them. */
const WRITE = `${READ},write-file,truncate,refer,make-reg,make-dir,remove-file,remove-dir`;

/** What fonts there are, for LuaLaTeX. The image comes with one for the system's fonts. */
const FONT_LIST = "luatex-cache/generic/names";
const SYSTEM_FONT_LIST = path.join("/var/lib/texmf", FONT_LIST);

/** The programs without which there is no LaTeX. */
const TOOLS = ["latexmk", "pdflatex", "pdftocairo", "pdfinfo", "synctex", "setpriv"];
const where = (tool: string) =>
  ["/usr/local/bin", "/usr/bin", "/bin"].map((d) => path.join(d, tool)).find((f) => existsSync(f));

export interface BuildOptions extends CompileOptions {
  /** A folder that keeps what TeX writes, which makes the next run faster. */
  out: string;
  figures?: Drawn;
}
export interface Build {
  /** Where the PDF is. Null if there is none. */
  pdf: string | null;
  problems: Problem[];
}

/**
 * Compiles LaTeX with latexmk. TeX is a programming language that can read and
 * write files, so everything runs in a sandbox of the kernel (Landlock) that
 * only lets it see the project. It can still find out whether a path exists, but
 * not what is in a file or folder. Biber can load files from the web, so there
 * is no network either.
 */
export class LatexCli implements Engine {
  private constructor(
    readonly runner: Runner,
    private readonly typst: TypstCli,
  ) {}

  /** Null if this server has no LaTeX, or could not keep documents apart. */
  static async find(typst: TypstCli, log: Logger): Promise<LatexCli | null> {
    if (!where("latexmk")) return null;
    const missing = TOOLS.filter((t) => !where(t));
    if (missing.length) {
      log.warn({ missing }, "LaTeX is off: programs are missing");
      return null;
    }
    const cli = new LatexCli(typst.runner, typst);
    if (await cli.isSafe()) return cli;
    log.warn(
      "LaTeX is off: this system cannot confine it (it needs Landlock, so Linux 5.13 or later, and seccomp)",
    );
    return null;
  }

  /** Tries out whether the sandbox lets the right things through, and nothing else. */
  private async isSafe() {
    const dir = await this.runner.tempDir();
    const at = (name: string) => path.join(dir, name);
    const cat = async (file: string) =>
      (await this.sandboxed("cat", [file], { cwd: at("in"), read: [at("in")] })).stdout;
    // latexmk is written in Perl, so it is there.
    const denied = ["-e", 'print socket(S, 2, 1, 0) || utime(1, 1, "file") ? "open" : "closed"'];
    try {
      for (const name of ["in", "outside"]) {
        await mkdir(at(name));
        await writeFile(path.join(at(name), "file"), name);
      }
      return (
        (await cat(path.join(at("in"), "file"))) === "in" &&
        (await cat(path.join(at("outside"), "file"))) === "" &&
        (await cat(`/proc/${process.pid}/environ`)) === "" &&
        (await this.sandboxed("perl", denied, { cwd: at("in") })).stdout === "closed"
      );
    } catch {
      return false;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  /** Runs a program that sees the system's files, `read` and `write`, and nothing else. */
  sandboxed(
    tool: string,
    args: string[],
    o: {
      cwd: string;
      read?: string[];
      /** A folder. It also takes temporary files. */
      write?: string;
      env?: NodeJS.ProcessEnv;
      stdin?: string;
      timeoutMs?: number;
    },
  ): Promise<Executed> {
    const [command, wrapped] = sandbox(this.runner.paths, tool, args, o);
    return this.runner.exec(command, wrapped, {
      cwd: o.cwd,
      env: texEnv(o.write, o.env),
      maxMb: MAX_MB,
      timeoutMs: o.timeoutMs ?? TIMEOUT_MS,
      ...(o.write ? { out: o.write } : {}),
      ...(o.stdin === undefined ? {} : { stdin: o.stdin }),
    });
  }

  /** Where the pictures of a document are made that LaTeX can't read. */
  figures = (dir: string) => new FigureFolder(this.typst, dir);

  /** One run of latexmk, which calls TeX as often as it takes. Needs a slot of the runner. */
  async build({ figures = NO_FIGURES, ...options }: BuildOptions): Promise<Build> {
    const o = { ...options, root: figures.root ?? options.root };
    const file = path.basename(o.main);
    // latexmk hands the name to a shell.
    if (!/^[\p{L}\p{N}_][\p{L}\p{N}_ .,+()-]*$/u.test(file))
      throw new CompileError(
        `LaTeX can't work with the file name "${file}". Rename it, with letters and digits only.`,
      );
    // Paths in LaTeX start at the folder of the main file.
    const cwd = path.join(o.root, path.dirname(o.main));
    const source = await readFile(path.join(o.root, o.main), "utf8");
    const program = programOf(source);
    const mode = { pdflatex: "-pdf", xelatex: "-pdfxe", lualatex: "-pdflua" }[program];
    const all = await readdir(o.root, { recursive: true, withFileTypes: true });
    // \include writes next to the output, in a folder with the same name.
    for (const d of all.filter((e) => e.isDirectory())) {
      const rel = path.relative(cwd, path.join(d.parentPath, d.name));
      if (rel && !rel.startsWith("..")) await mkdir(path.join(o.out, rel), { recursive: true });
    }
    for (const dir of [".home", ".tmp"]) await mkdir(path.join(o.out, dir), { recursive: true });
    if (o.hasFonts) await writeFile(path.join(o.out, ".fonts.conf"), fontConfig(o.root));
    // LuaLaTeX only takes the list from a folder it can write to, and takes seconds to make one.
    const fontList = path.join(o.out, ".home/texmf-var", FONT_LIST);
    if (program === "lualatex" && !existsSync(fontList) && existsSync(SYSTEM_FONT_LIST))
      await cp(SYSTEM_FONT_LIST, fontList, { recursive: true });

    // latexmk sees that a file has changed, but not that one it did not find is there now.
    const names = all
      .filter((e) => e.isFile())
      .map((e) => path.join(e.parentPath, e.name))
      .join("\n");
    const before = await readFile(path.join(o.out, ".names"), "utf8").catch(() => null);
    const isNew = before !== null && before !== names;
    if (before !== names) await writeFile(path.join(o.out, ".names"), names);

    const stem = path.join(o.out, file.replace(/\.tex$/i, ""));
    const { stopped, stdout, stderr } = await this.sandboxed(
      "latexmk",
      [
        // A project's .latexmkrc is a program that would be run.
        "-norc",
        mode,
        "-f",
        ...(isNew ? ["-g"] : []),
        "-interaction=nonstopmode",
        "-file-line-error",
        "-synctex=1",
        "-no-shell-escape",
        `-outdir=${o.out}`,
        `./${file}`,
      ],
      {
        cwd,
        read: [o.root],
        write: o.out,
        env: {
          // LuaLaTeX only looks into subfolders with the slashes.
          OSFONTDIR: `${o.root}//:/usr/share/fonts//`,
          ...(o.hasFonts ? { FONTCONFIG_FILE: path.join(o.out, ".fonts.conf") } : {}),
        },
      },
    );
    if (stopped) throw new CompileError(stopped);
    if ((await folderSize(o.out)) > MAX_OUTPUT) throw new CompileError(TOO_LARGE);

    const read = (f: string) => lastPart(f).catch(() => "");
    const relative = (f: string) => {
      const rel = path.relative(o.root, path.resolve(cwd, f));
      return rel.startsWith("..") || path.isAbsolute(rel) ? null : rel;
    };
    const bibs = all
      .filter((e) => e.isFile() && e.name.endsWith(".bib"))
      .map((e) => path.relative(o.root, path.join(e.parentPath, e.name)));
    const utf8 = (s: string) => Buffer.from(s, "latin1").toString("utf8");
    const log = utf8(await read(`${stem}.log`));
    const problems = [
      ...figures.problems,
      ...readBibliographyLog(utf8(await read(`${stem}.blg`)), bibs, o.main),
      ...readLog(log, { main: o.main, relative }).filter((p) => !figures.isKnown(p.message)),
    ].map((p) => ({ ...p, message: p.message.replaceAll(`${o.root}/`, "") }));
    // The PDF of an earlier run stays if this one has failed.
    const pdf =
      /^Output written on /m.test(log) && existsSync(`${stem}.pdf`) ? `${stem}.pdf` : null;
    if (!pdf && !problems.some((p) => p.severity === "error")) {
      // TeX gives up at once when it finds a file, but may not open it.
      const denied = /^(?:[\w-]+: )?(\/.+): Permission denied$/m.exec(`${stdout}\n${stderr}`)?.[1];
      problems.push({
        path: o.main,
        line: 0,
        severity: "error",
        message: denied
          ? `"${denied}" is not part of this project, so it can't be used.`
          : /No pages of output/.test(log)
            ? "The document is empty."
            : "LaTeX stopped without saying why.",
      });
    }
    return { pdf, problems };
  }

  async compile(format: ExportFormat, o: CompileOptions): Promise<Compiled> {
    return this.render(format, o);
  }

  async render(
    format: ExportFormat,
    o: CompileOptions & { maxPictures?: number },
  ): Promise<Rendered> {
    const drawings = await this.runner.tempDir();
    try {
      const folder = this.figures(drawings);
      const figures = await folder.prepare(o);
      const result = await this.pages(format, o, figures);
      const files = await Promise.all(
        figures.files.map(async (f) => [f, await readFile(folder.file(f))] as const),
      );
      return { ...result, figures: new Map(files) };
    } finally {
      await rm(drawings, { recursive: true, force: true });
    }
  }

  private pages(
    format: ExportFormat,
    o: CompileOptions & { maxPictures?: number },
    figures: Drawn,
  ): Promise<Rendered> {
    return this.runner.slot(async () => {
      const dir = await this.runner.tempDir();
      try {
        const { pdf, problems } = await this.build({ ...o, out: dir, figures });
        const of = (s: Problem["severity"]) => describe(problems.filter((p) => p.severity === s));
        if (!pdf) throw new CompileError(of("error"));
        const source = await readFile(path.join(o.root, o.main), "utf8");
        const info = await this.info(pdf);
        const ranges = readRanges(o.pages, info.pages ?? 1);
        const chosen = ranges.reduce((n, [a, b]) => n + b - a + 1, 0);
        checkPictures(format, chosen, o.maxPictures);
        return {
          files: await this.draw(format, pdf, o.pages ? ranges : null, o.ppi ?? 144),
          title: info.title ?? titleOf(source),
          pages: o.pages ? chosen : info.pages,
          errors: of("error"),
          warnings: of("warning"),
        };
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });
  }

  /** The title and page count of a PDF. */
  async info(pdf: string) {
    const dir = path.dirname(pdf);
    const { stdout } = await this.sandboxed("pdfinfo", [pdf], { cwd: dir, read: [dir] });
    const pages = /^Pages:\s+(\d+)/m.exec(stdout)?.[1];
    return {
      title: /^Title:[ \t]+(\S.*)$/m.exec(stdout)?.[1]?.trim() || null,
      pages: pages ? Number(pages) : null,
    };
  }

  /** Pages of a PDF as files of their own. */
  async draw(format: ExportFormat, pdf: string, ranges: Range[] | null, ppi: number) {
    if (format === "pdf" && !ranges) return [await readFile(pdf)];
    const dir = path.dirname(pdf);
    const out = await this.runner.tempDir();
    try {
      const list = ranges ?? [[1, (await this.info(pdf)).pages ?? 1] as Range];
      if (format === "pdf") {
        // One page each, which are put together again in the order that was asked for.
        const parts: string[] = [];
        for (const [i, [a, b]] of list.entries()) {
          const args = ["-f", String(a), "-l", String(b), pdf, `${out}/${i}-%09d.pdf`];
          await this.need("pdfseparate", args, dir, out);
          for (let n = a; n <= b; n++) parts.push(`${out}/${i}-${String(n).padStart(9, "0")}.pdf`);
        }
        if (parts.length > 1) await this.need("pdfunite", [...parts, `${out}/all.pdf`], dir, out);
        return [await readFile(parts.length > 1 ? `${out}/all.pdf` : (parts[0] ?? pdf))];
      }
      const files: Buffer[] = [];
      let size = 0;
      for (const [a, b] of list)
        for (let n = a; n <= b; n++) {
          // Drawn one by one, as an SVG only has room for one page.
          const target = `${out}/page`;
          const args = [`-${format}`, "-f", String(n), "-l", String(n)];
          if (format === "png") args.push("-r", String(ppi), "-singlefile");
          await this.need(
            "pdftocairo",
            [...args, pdf, format === "svg" ? `${target}.svg` : target],
            dir,
            out,
          );
          size += (await stat(`${target}.${format}`)).size;
          if (size > MAX_OUTPUT) throw new CompileError(TOO_LARGE);
          files.push(await readFile(`${target}.${format}`));
        }
      return files;
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  }

  /** Tidies up a source. Null if there is no tool for it, or it can't make sense of the text. */
  async format(source: string) {
    const tool = path.resolve(this.runner.paths.toolsDir, "tex-fmt");
    if (!existsSync(tool)) return null;
    const r = await this.sandboxed(tool, ["--stdin", "--nowrap", "--noconfig", "--quiet"], {
      cwd: "/",
      read: [tool],
      stdin: source,
      timeoutMs: 10_000,
    });
    return r.code === 0 && !r.stopped && r.stdout ? r.stdout : null;
  }

  private async need(tool: string, args: string[], read: string, write: string) {
    const r = await this.sandboxed(tool, args, { cwd: write, read: [read], write });
    if (r.stopped) throw new CompileError(r.stopped);
    if (r.code !== 0) throw new CompileError("The pages of this document can't be drawn.");
  }
}

const MAX_LOG = 4 * 1024 * 1024;

/** The end of a log, which says how it went. A document can write as much into it as it likes. */
async function lastPart(file: string) {
  const f = await open(file);
  try {
    const { size } = await f.stat();
    const length = Math.min(size, MAX_LOG);
    const { buffer, bytesRead } = await f.read(Buffer.alloc(length), 0, length, size - length);
    return buffer.toString("latin1", 0, bytesRead);
  } finally {
    await f.close();
  }
}

/** The command that starts a program inside the sandbox. */
export function sandbox(
  paths: ToolPaths,
  tool: string,
  args: string[],
  o: { read?: string[]; write?: string },
): [string, string[]] {
  const rule = (access: string, target: string) => [
    "--landlock-rule",
    `path-beneath:${access}:${target}`,
  ];
  return [
    "setpriv",
    [
      "--no-new-privs",
      "--seccomp-filter",
      filterFile(paths),
      "--landlock-access",
      "fs",
      ...SYSTEM.filter((d) => existsSync(d)).flatMap((d) =>
        rule(statSync(d).isDirectory() ? READ : "read-file", d),
      ),
      ...rule("read-file,write-file", "/dev/null"),
      ...(o.read ?? []).flatMap((d) =>
        rule(statSync(d).isDirectory() ? READ : "read-file,execute", d),
      ),
      ...(o.write ? rule(WRITE, o.write) : []),
      tool,
      ...args,
    ],
  ];
}

/** Nothing of the server's own environment, and every cache in the output folder. */
function texEnv(out: string | undefined, more: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const home = path.join(out ?? "/nonexistent", ".home");
  return {
    PATH: "/usr/local/bin:/usr/bin:/bin",
    LANG: "C.UTF-8",
    HOME: home,
    XDG_CACHE_HOME: home,
    TMPDIR: out ? path.join(out, ".tmp") : "/nonexistent",
    TEXMFHOME: path.join(home, "texmf"),
    TEXMFVAR: path.join(home, "texmf-var"),
    TEXMFCONFIG: path.join(home, "texmf-config"),
    // The sandbox decides. TeX's own rules would keep LuaLaTeX from its fonts.
    openin_any: "a",
    openout_any: "a",
    // Long lines in the log are cut otherwise, and paths with them.
    max_print_line: "1000",
    error_line: "254",
    half_error_line: "238",
    ...more,
  };
}

const fontConfig = (root: string) => `<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "fonts.dtd">
<fontconfig>
  <include ignore_missing="yes">/etc/fonts/fonts.conf</include>
  <dir>${root.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</dir>
</fontconfig>
`;

type Range = [from: number, to: number];

/** "1-3,5" as pairs, without pages that the document does not have. */
export function readRanges(pages: string | undefined, count: number): Range[] {
  if (!pages) return [[1, count]];
  const out = pages.split(",").flatMap((p): Range[] => {
    const [a = 1, b = a] = p.split("-").map(Number);
    return a <= count && a <= b && a > 0 ? [[a, Math.min(b, count)]] : [];
  });
  if (!out.length)
    throw new CompileError(`The document only has ${count} ${count === 1 ? "page" : "pages"}.`);
  return out;
}
