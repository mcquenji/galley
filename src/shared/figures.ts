import { diagramSource } from "./diagrams";
import { dirName, extension, resolvePath } from "./doc";
import { referencesIn } from "./latex";

/**
 * Figures that LaTeX can't read by itself: drawings, diagrams that are written
 * as text, and figures in Typst. A document names a PDF next to them, and
 * Galley makes that PDF out of the figure before every run.
 */

/** These are the work of someone, so a PDF of the same name is an old export of them. */
const isEditable = (path: string) =>
  extension(path) === "typ" || /\.drawio\.svg$/i.test(path) || diagramSource(path) !== undefined;
const isForeignPicture = (path: string) => ["svg", "webp", "gif"].includes(extension(path));

export const becomesPdf = (path: string) => isEditable(path) || isForeignPicture(path);

/** What to write in LaTeX to show a picture. */
export const graphicOf = (path: string) =>
  becomesPdf(path) ? path.replace(/\.[^./]+$/, ".pdf") : path;

/**
 * The file that a picture in a LaTeX document is made from, if it is not there
 * as such. `wanted` is a path from the top of the project, maybe without its ending.
 */
export function sourceOfGraphic(wanted: string, paths: ReadonlySet<string>): string | null {
  const given = extension(wanted);
  if (paths.has(wanted) && given !== "pdf") return null;
  const stem = given === "pdf" ? wanted.slice(0, -4) : wanted;
  if (given !== "pdf" && ["png", "jpg", "jpeg"].some((e) => paths.has(`${stem}.${e}`))) return null;
  const made = [...paths].filter((p) => becomesPdf(p) && p.replace(/\.[^./]+$/, "") === stem);
  const own = made.filter(isEditable).sort()[0];
  if (own) return own;
  return paths.has(`${stem}.pdf`) ? null : (made.sort()[0] ?? null);
}

/** Where LaTeX looks for pictures, seen from the top of the project. */
export function graphicFolders(mainPath: string, mainText: string): string[] {
  const more = referencesIn(mainText)
    .filter((r) => r.command === "graphicspath")
    .map((r) => r.path);
  const here = dirName(mainPath);
  return ["", ...more].flatMap((f) => resolvePath(here, f ? `${f}/.` : ".") ?? []);
}
