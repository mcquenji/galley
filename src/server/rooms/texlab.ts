import { existsSync } from "node:fs";
import path from "node:path";
import { extension } from "../../shared/doc.js";
import { sandbox } from "../latex/cli.js";
import { type ToolPaths, toolEnv } from "../tools/runner.js";
import { LanguageServer, type ServerOptions } from "./lsp.js";

/**
 * The language server for LaTeX. It only completes and explains: compiling is
 * done by Galley, so its own builds stay off, and problems come from the log.
 */
export class Texlab extends LanguageServer {
  static at = (paths: ToolPaths) => path.resolve(paths.toolsDir, "texlab");
  static isInstalled = (paths: ToolPaths) => existsSync(Texlab.at(paths));

  /** What it knows about. */
  static reads = (file: string) => ["tex", "sty", "cls", "ltx", "bib"].includes(extension(file));

  constructor(o: ServerOptions & { paths: ToolPaths }) {
    const settings = { build: { onSave: false }, chktex: { onEdit: false, onOpenAndSave: false } };
    super(o, {
      name: "texlab",
      languageId: (file) => (extension(file) === "bib" ? "bibtex" : "latex"),
      command: sandbox(o.paths, Texlab.at(o.paths), [], {
        read: [o.root, Texlab.at(o.paths)],
      }),
      env: { ...toolEnv(o.paths), HOME: "/nonexistent" },
      configuration: (section) => (section === "texlab" ? settings : null),
    });
  }
}
