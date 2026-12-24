import { TypstCli } from "../typst/cli.js";
import type { Engine, Runner } from "./runner.js";

/** What compiles the documents of this server. */
export class Engines {
  readonly typst: TypstCli;

  constructor(readonly runner: Runner) {
    this.typst = new TypstCli(runner);
  }

  get paths() {
    return this.runner.paths;
  }

  /** The one for a main file. */
  of(_main: string): Engine {
    return this.typst;
  }
}
