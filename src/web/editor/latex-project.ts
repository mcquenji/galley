import { Facet } from "@codemirror/state";
import { extension, languageOf } from "../../shared/doc";
import { packagesOf, preambleEnd } from "../../shared/latex";
import type { Session } from "../lib/session";
import { type LatexInsertion, preambleLines } from "./insert-latex";

type Needs = Pick<LatexInsertion, "packages" | "preamble">;

/** What an editor for a part of a LaTeX document has to know about the whole. */
export interface LatexProject {
  /** The packages that are loaded already. */
  packages: () => Set<string>;
  /** Adds what is missing to the main file. */
  add: (needs: Needs) => void;
}
export const latexProject = Facet.define<LatexProject, LatexProject | null>({
  combine: (values) => values[0] ?? null,
});

export function projectOf(session: Session, fileId: string): LatexProject {
  const target = () => {
    const { main } = session.get();
    return main && languageOf(main.path) === "latex" ? main.id : fileId;
  };
  return {
    packages: () =>
      new Set(
        session
          .get()
          .files.filter((f) => f.id === target() || ["sty", "cls"].includes(extension(f.path)))
          .flatMap((f) => [...packagesOf(session.text(f.id)?.toString() ?? "")]),
      ),
    add(needs) {
      const text = session.text(target());
      const source = text?.toString() ?? "";
      const at = preambleEnd(source);
      const lines = preambleLines(source, needs).join("\n");
      if (!text || at === null || !lines) return;
      const insert = source[at] === "\n" ? `\n${lines}` : `${lines}\n`;
      session.doc.transact(() => text.insert(at, insert));
    },
  };
}
