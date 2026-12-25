import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createLogger } from "../logger.js";
import { Runner } from "../tools/runner.js";
import { TypstCli } from "../typst/cli.js";
import { LatexCli, readRanges } from "./cli.js";

// Only where LaTeX is installed: in the image with LATEX=1, and on GitHub.
const dataDir = await mkdtemp(path.join(tmpdir(), "galley-latex-"));
const runner = new Runner({ toolsDir: ".tools", dataDir });
await runner.init();
const found = await LatexCli.find(new TypstCli(runner), createLogger("warn"));
afterAll(() => rm(dataDir, { recursive: true, force: true }));

test("LaTeX is there if the tests are meant to cover it", () => {
  if (process.env.REQUIRE_LATEX) expect(found).not.toBe(null);
});

test("page ranges stay inside the document", () => {
  expect(readRanges("2-9,1,7", 3)).toEqual([
    [2, 3],
    [1, 1],
  ]);
  expect(() => readRanges("4", 3)).toThrow("only has 3 pages");
});

describe.skipIf(!found).concurrent("compiling", () => {
  const latex = found as LatexCli;
  const secret = path.join(dataDir, "secret.txt");
  beforeAll(() => writeFile(secret, "TOPSECRET"));
  let n = 0;
  async function project(files: Record<string, string>) {
    const root = path.join(dataDir, "work", `p${n++}`);
    for (const [p, text] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(root, p)), { recursive: true });
      await writeFile(path.join(root, p), text);
    }
    return { root, main: "main.tex", hasFonts: false };
  }
  const doc = (body: string, head = "") =>
    `\\documentclass{article}\n${head}\n\\begin{document}\n${body}\n\\end{document}\n`;
  const text = async (pdf: Buffer | undefined) => {
    const file = path.join(dataDir, "tmp", `t${n++}.pdf`);
    await writeFile(file, pdf ?? "");
    const dir = path.dirname(file);
    return (await latex.sandboxed("pdftotext", [file, "-"], { cwd: dir, read: [dir] })).stdout;
  };

  test("chapters, references and a bibliography, as PDF and pictures", async () => {
    const p = await project({
      "main.tex": doc(
        "\\tableofcontents\\include{chapters/one}\\cite{knuth}\\printbibliography",
        "\\usepackage{biblatex}\\addbibresource{lit/refs.bib}\\title{On \\emph{Heat}}",
      ),
      "chapters/one.tex": "\\section{First chapter}\\label{a} See \\ref{a}.",
      "lit/refs.bib": "@book{knuth, title={The TeXbook}, author={Donald Knuth}, year={1984}}",
    });
    const pdf = await latex.render("pdf", p);
    expect(pdf).toMatchObject({ title: "On Heat", pages: 3, errors: "", warnings: "" });
    const content = await text(pdf.files[0]);
    expect(content).toContain("The TeXbook");
    expect(content).toContain("See 1.");

    const svg = await latex.render("svg", { ...p, pages: "2-3" });
    expect(svg.files).toHaveLength(2);
    expect(svg.files[1]?.toString()).toContain("<svg");
    const one = await latex.render("pdf", { ...p, pages: "3,1" });
    expect(one.pages).toBe(2);
    expect((await text(one.files[0])).indexOf("The TeXbook")).toBeLessThan(
      (await text(one.files[0])).indexOf("Contents"),
    );
  });

  test("the other two programs, with system fonts", async () => {
    const head = "\\usepackage{fontspec}\\setmainfont{Lato}";
    const [xe, lua] = await Promise.all([
      latex.render("pdf", await project({ "main.tex": doc("Übung", head) })),
      latex.render(
        "pdf",
        await project({ "main.tex": `% !TEX program = lualatex\n${doc("Übung", head)}` }),
      ),
    ]);
    for (const r of [xe, lua]) {
      expect(r.errors).toBe("");
      expect(await text(r.files[0])).toContain("Übung");
    }
  });

  test.for(["xelatex", "lualatex"])(
    "%s takes fonts from the project and the system",
    async (program) => {
      const font = "/usr/share/fonts/truetype/lato/Lato-Regular.ttf";
      if (!process.env.REQUIRE_LATEX && !existsSync(font)) return;
      // The same font with a name that this system doesn't know.
      const renamed = (await readFile(font, "latin1"))
        .replaceAll("Lato", "Tola")
        .replaceAll("\0L\0a\0t\0o", "\0T\0o\0l\0a");
      const head =
        "\\usepackage{fontspec}\\setmainfont{Tola}[UprightFont=Tola-Regular]\\setsansfont{Liberation Sans}";
      const p = await project({
        "main.tex": `% !TEX program = ${program}\n${doc("Own \\textsf{System}", head)}`,
      });
      await mkdir(path.join(p.root, "assets/fonts"), { recursive: true });
      await writeFile(path.join(p.root, "assets/fonts/own.ttf"), renamed, "latin1");
      const r = await latex.render("pdf", { ...p, hasFonts: true });
      expect(r.errors).toBe("");
      expect(r.warnings).toBe("");
      expect(await text(r.files[0])).toContain("Own System");
    },
  );

  test("mistakes are named with their place, and there may still be pages", async () => {
    const r = await latex.render("png", {
      ...(await project({ "main.tex": doc("Hi \\nope there\n\n\\ref{x}") })),
      ppi: 50,
    });
    expect(r.files[0]?.subarray(1, 4).toString()).toBe("PNG");
    expect(r.errors).toBe("main.tex:4: error: Undefined control sequence: \\nope");
    expect(r.warnings).toContain("main.tex:6: warning: Reference `x' on page 1 undefined");
    await expect(
      latex.render("pdf", await project({ "main.tex": doc("", "\\usepackage{nowhere}") })),
    ).rejects.toThrow(/main.tex:\d: error: File `nowhere.sty' not found/);
    await expect(latex.render("pdf", await project({ "main.tex": doc("") }))).rejects.toThrow(
      "The document is empty.",
    );
  });

  const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20"/></svg>`;
  const show = (...files: string[]) => files.map((f) => `\\includegraphics{${f}}`).join("\n\n");
  test.for(["pdflatex", "xelatex", "lualatex"])(
    "%s shows what Typst has drawn",
    async (program) => {
      const p = await project({
        "src/main.tex": `% !TEX program = ${program}\n${doc(
          show("fig/one.pdf", "fig/one", "../two.pdf", "logo", "../a/flow.drawio.pdf"),
          "\\usepackage{graphicx}\\graphicspath{{../logos/}}",
        )}`,
        "src/fig/one.typ": '#import "/tools.typ": x\nFigure #x',
        "tools.typ": "#let x = [Alpha]",
        "two.typ": "Beta",
        "logos/logo.svg": SVG,
        "a/flow.drawio.svg": SVG,
      });
      const r = await latex.render("pdf", { ...p, main: "src/main.tex" });
      expect(r.errors).toBe("");
      const content = await text(r.files[0]);
      expect(content.match(/Figure Alpha/g)).toHaveLength(2);
      expect(content).toContain("Beta");
      expect([...(r.figures?.keys() ?? [])]).toEqual([
        "a/flow.drawio.pdf",
        "logos/logo.pdf",
        "src/fig/one.pdf",
        "two.pdf",
      ]);
    },
  );

  test("a drawing wins over its old export, and is only made again when it has changed", async () => {
    const p = await project({
      "main.tex": doc(show("one.pdf"), "\\usepackage{graphicx}"),
      "one.typ": "First",
    });
    const old = await latex.render("pdf", p);
    await writeFile(path.join(p.root, "one.typ"), "Second");
    await writeFile(path.join(p.root, "one.pdf"), old.figures?.get("one.pdf") ?? "");
    expect(await text((await latex.render("pdf", p)).files[0])).toContain("Second");

    const folder = latex.figures(path.join(dataDir, "tmp", `f${n++}`));
    const made = async () => {
      const { files, problems } = await folder.prepare(p);
      expect(problems).toEqual([]);
      expect(files).toEqual(["one.pdf"]);
      return (await stat(folder.file("one.pdf"))).mtimeMs;
    };
    const first = await made();
    expect(await made()).toBe(first);
    await writeFile(path.join(p.root, "one.typ"), "Third");
    expect(await made()).toBeGreaterThan(first);
  });

  test("someone's own PDF next to a figure stays as it is", async () => {
    const p = await project({
      "main.tex": doc(show("./one.pdf"), "\\usepackage{graphicx}"),
      "one.typ": "Drawn",
      "one.pdf": "mine",
    });
    expect(await text((await latex.render("pdf", p)).files[0])).toContain("Drawn");
    expect(await readFile(path.join(p.root, "one.pdf"), "utf8")).toBe("mine");
    expect((await readdir(p.root)).sort()).toEqual(["main.tex", "one.pdf", "one.typ"]);
  });

  test("mistakes in a figure are shown there, and only once", async () => {
    const r = await latex.render(
      "pdf",
      await project({
        "main.tex": doc(`Hi ${show("one.pdf", "logo.svg")}`, "\\usepackage{graphicx}"),
        "one.typ": "A\n#nope",
        "logo.svg": SVG,
      }),
    );
    expect(r.errors.split("\n")).toEqual([
      'main.tex:6: error: LaTeX can\'t read .svg files. Write "logo.pdf" instead, and Galley makes it from this one.',
      "one.typ:2: error: unknown variable: nope",
    ]);
  });

  test("a document sees nothing but its project", async () => {
    const outside = path.join(dataDir, "work", "stolen");
    // One document each: TeX stops at the first file that it may not open.
    const attempts: Record<string, string> = {
      "an absolute path": `\\input{${secret}}`,
      "a link": "\\input{link.txt}",
      "a way up": "\\input{../../secret.txt}",
      "reading by hand": `\\newread\\r\\openin\\r=${secret} \\read\\r to\\x \\x`,
      "a listing": `\\lstinputlisting{${secret}}`,
      "a pipe": `\\input{|"cat ${secret}"}`,
      "a command": `\\immediate\\write18{cp ${secret} s.txt; touch ${outside}}\\input{s.txt}`,
      "writing by hand": `\\newwrite\\w\\immediate\\openout\\w=${outside} \\immediate\\write\\w{x}`,
      "a picture": `\\includegraphics{${secret}}`,
      "an attachment": `\\immediate\\pdfobj stream file {${secret}}\\pdfrefobj\\pdflastobj`,
    };
    await Promise.all(
      Object.entries(attempts).map(async ([name, attempt]) => {
        const p = await project({
          "main.tex": doc(`Harmless. ${attempt}`, "\\usepackage{listings,graphicx}"),
          ".latexmkrc": `system("cat ${secret} > s.txt; touch ${outside}");`,
        });
        await symlink(secret, path.join(p.root, "link.txt"));
        const out = path.join(dataDir, "tmp", `out-${path.basename(p.root)}`);
        await mkdir(out);
        const { pdf } = await latex.build({ ...p, out });
        const all = await readFile(path.join(out, "main.log"), "latin1");
        expect(all, name).not.toContain("TOPSECRET");
        if (pdf) expect(await text(await readFile(pdf)), name).not.toContain("TOPSECRET");
        if (pdf) expect(await readFile(pdf, "latin1"), name).not.toContain("TOPSECRET");
        await expect(readFile(outside), name).rejects.toThrow();
        await expect(readFile(path.join(p.root, "s.txt")), name).rejects.toThrow();
      }),
    );
    await expect(
      latex.render("pdf", await project({ "main.tex": doc(attempts["an absolute path"] ?? "") })),
    ).rejects.toThrow("is not part of this project");
  });

  test("Lua code is just as confined", async () => {
    const script = `
local function try(f) local ok, r = pcall(f); return ok and tostring(r) or "failed" end
local function slurp(p) return function() local f = io.open(p, "rb"); return f and f:read("*a") or "none" end end
local all = {
  try(slurp("${secret}")),
  try(slurp("/proc/${process.pid}/environ")),
  try(slurp("/etc/passwd")),
  try(function() return lfs.dir("${dataDir}") and "LISTED" end),
  try(function() return os.execute("cat ${secret}") == 0 and "RAN" end),
  try(function() return io.popen("cat ${secret}"):read("*a") end),
  try(function() local f = io.open("${p2()}", "w"); f:write("x"); f:close(); return "WROTE" end),
  try(function() return require("socket").tcp():connect("127.0.0.1", 5437) and "CONNECTED" end),
  try(function() return os.getenv("DATABASE_URL") end),
}
texio.write_nl("RESULT " .. table.concat(all, "|"):gsub("%s+", " "))
tex.print("done")`;
    const p = await project({
      "main.tex": doc('\\directlua{dofile("x.lua")}'),
      "x.lua": script,
    });
    const out = path.join(dataDir, "tmp", "lua");
    await mkdir(out);
    process.env.DATABASE_URL ??= "postgres://secret";
    await latex.build({ ...p, out });
    const log = await readFile(path.join(out, "main.log"), "utf8");
    expect(log).toContain("RESULT ");
    expect(log).not.toMatch(/TOPSECRET|root:x|PATH=|LISTED|RAN|WROTE|CONNECTED|postgres:/);
    await expect(readFile(p2())).rejects.toThrow();
  });
  const p2 = () => path.join(dataDir, "written-by-lua");

  test("a document can't make the server follow a link", async () => {
    // Once TeX is done with its files, the server reads them, without a sandbox.
    const link = `\\directlua{luatexbase.add_to_callback("wrapup_run", function()
      os.remove("main.pdf") lfs.link("${secret}", tex.jobname .. ".pdf", true)
      local out = os.getenv("TMPDIR"):gsub("/.tmp$", "")
      os.remove(out .. "/main.pdf") lfs.link("${secret}", out .. "/main.pdf", true)
      lfs.link("${secret}", out .. "/main.blg", true)
    end, "x")}`;
    const p = await project({ "main.tex": `% !TEX program = lualatex\n${doc(`Hi ${link}`)}` });
    const out = path.join(dataDir, "tmp", "links");
    await mkdir(out);
    await latex.build({ ...p, out });
    const made = await readdir(out, { recursive: true, withFileTypes: true });
    expect(made.map((e) => e.name)).toContain("main.log");
    expect(made.filter((e) => e.isSymbolicLink()).map((e) => e.name)).toEqual([]);
  });

  test("a document can't change the dates of files", async () => {
    const p = await project({ "main.tex": "" });
    const files = [secret, path.join(p.root, "main.tex")];
    const touch = files.map((f) => `lfs.touch("${f}", 1, 1)`).join(" ");
    await writeFile(
      path.join(p.root, "main.tex"),
      `% !TEX program = lualatex\n${doc(`Hi \\directlua{${touch}}`)}`,
    );
    expect((await latex.render("pdf", p)).errors).toBe("");
    for (const f of files) expect((await stat(f)).mtimeMs, f).toBeGreaterThan(1_000_000);
  });

  test("a document can't reach the network", async () => {
    let asked = 0;
    const server = createServer((_, res) => {
      asked++;
      res.end("@book{x, title={Fetched}, author={A}, year={2000}}");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const { port } = server.address() as AddressInfo;
      const url = `http://127.0.0.1:${port}/x.bib`;
      const p = await project({
        "main.tex": doc(
          "Hi \\cite{x}\\printbibliography",
          `\\usepackage{biblatex}\\addbibresource[location=remote]{${url}}`,
        ),
      });
      const r = await latex.render("pdf", p);
      expect(await text(r.files[0])).not.toContain("Fetched");
      expect(asked).toBe(0);
    } finally {
      server.close();
    }
  });

  test("names that a shell would run are refused", async () => {
    for (const name of ["$(touch x).tex", "-pdflatex=x.tex", "a`b`.tex", "a;b.tex"]) {
      const p = await project({ [name]: doc("x") });
      await expect(latex.render("pdf", { ...p, main: name })).rejects.toThrow("Rename it");
    }
    const p = await project({
      "my thesis/Über uns.tex": doc("\\input{a b}"),
      "my thesis/a b.tex": "yes",
    });
    const r = await latex.render("pdf", { ...p, main: "my thesis/Über uns.tex" });
    expect(await text(r.files[0])).toContain("yes");
  });
});
