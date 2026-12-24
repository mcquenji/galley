import { languageOf } from "../../shared/doc.js";
import { UserError } from "../errors.js";
import { LatexCli } from "../latex/cli.js";
import type { Logger } from "../logger.js";
import { TypstCli } from "../typst/cli.js";
import type { Engine, Runner } from "./runner.js";

/** What compiles the documents of this server. */
export class Engines {
  private constructor(
    readonly runner: Runner,
    readonly typst: TypstCli,
    /** Null on servers that were set up without it. */
    readonly latex: LatexCli | null,
  ) {}

  static async start(runner: Runner, log: Logger) {
    await runner.init();
    const typst = new TypstCli(runner);
    return new Engines(runner, typst, await LatexCli.find(typst, log));
  }

  get paths() {
    return this.runner.paths;
  }

  /** The one for a main file. */
  of(main: string): Engine {
    if (languageOf(main) !== "latex") return this.typst;
    if (!this.latex) throw new UserError(422, NO_LATEX);
    return this.latex;
  }
}

export const NO_LATEX = "This Galley server is not set up for LaTeX documents.";
