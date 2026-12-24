import { typst_lezer } from "codemirror-lang-typst/lezer";
import { baseName, dirName, type FileEntry, resolvePath } from "../../shared/doc.js";
import { graphicFolders, graphicOf, sourceOfGraphic } from "../../shared/figures.js";
import { endingsOf, referencesIn } from "../../shared/latex.js";

export interface TextChange {
  from: number;
  to: number;
  insert: string;
}

function relative(dir: string, target: string) {
  const from = dir ? dir.split("/") : [];
  const to = target.split("/");
  let same = 0;
  while (same < from.length && same < to.length - 1 && from[same] === to[same]) same++;
  return [...from.slice(same).map(() => ".."), ...to.slice(same)].join("/");
}

const stem = (path: string) => baseName(path).replace(/\.[^.]*$/, "");

/**
 * What has to change in a .typ file so that its paths still lead to the same
 * files after some were moved. Only strings in code count: file names in
 * running text, comments and code listings are left alone.
 */
export function followMoves(
  file: { path: string; text: string },
  files: FileEntry[],
  moved: (path: string) => string,
): TextChange[] {
  const targets = new Set(files.filter((f) => f.kind !== "folder").map((f) => f.path));
  const folders = new Set<string>();
  for (const f of files)
    for (let d = f.kind === "folder" ? f.path : dirName(f.path); d; d = dirName(d)) folders.add(d);

  const oldDir = dirName(file.path);
  const newDir = dirName(moved(file.path));
  // Reading a file takes far longer than finding out that no moved name is in it.
  if (
    oldDir === newDir &&
    ![...targets, ...folders].some((p) => moved(p) !== p && file.text.includes(baseName(p)))
  )
    return [];

  const changes: TextChange[] = [];
  typst_lezer()
    .language.parser.parse(file.text)
    .iterate({
      enter: ({ name, from, to, node }) => {
        if (name !== "Str" || node.parent?.name === "Math") return;
        const written = file.text.slice(from + 1, to - 1);
        if (!written || written.startsWith("@") || written.includes("\\")) return;
        // "figures/" is the start of a path that is put together in code.
        const folder = written.endsWith("/");
        const old = resolvePath(oldDir, written);
        if (!old || !(folder ? folders : targets).has(old)) return;
        const target = moved(old);
        let next = written.startsWith("/") ? `/${target}` : relative(newDir, target);
        if (written.startsWith("./") && !next.startsWith("../")) next = `./${next}`;
        if (folder) next += "/";
        if (resolvePath(newDir, written) !== target)
          changes.push({ from: from + 1, to: to - 1, insert: next });
        // `import "tools.typ"` alone also names the module after the file.
        const bare = node.parent?.name === "ModuleImport" && !node.nextSibling;
        if (bare && stem(old) !== stem(target) && /^[\p{L}_][\p{L}\p{N}_-]*$/u.test(stem(old)))
          changes.push({ from: to, to, insert: ` as ${stem(old)}` });
      },
    });
  return changes;
}

/**
 * The same for LaTeX, where paths start at the folder of the main file, in
 * whichever file they are written, and may leave out the ending.
 */
export function followMovesInLatex(
  file: { path: string; text: string },
  main: { path: string; text: string },
  files: FileEntry[],
  moved: (path: string) => string,
): TextChange[] {
  const targets = new Set(files.filter((f) => f.kind !== "folder").map((f) => f.path));
  const oldDir = dirName(main.path);
  const newDir = dirName(moved(main.path));
  const pictures = graphicFolders(main.path, main.text);
  const inFolder = (path: string, folder: string) => !folder || path.startsWith(`${folder}/`);

  const changes: TextChange[] = [];
  for (const { command, path: written, from, to } of referencesIn(file.text)) {
    const prefix = written.startsWith("./") ? "./" : "";
    const change = (next: string) => {
      const insert = next.startsWith("../") ? next : prefix + next;
      if (insert !== written) changes.push({ from, to, insert });
    };
    if (command === "graphicspath") {
      const old = resolvePath(oldDir, written);
      if (old && [...targets].some((t) => inFolder(t, old)))
        change(`${relative(newDir, `${folderAfter(old, targets, moved)}/x`).slice(0, -2)}/`);
      continue;
    }
    for (const folder of command === "includegraphics" ? pictures : [oldDir]) {
      const base = resolvePath(folder, written);
      if (!base) continue;
      const ending = endingsOf(command).find((e) => targets.has(base + e));
      const source = command === "includegraphics" ? sourceOfGraphic(base, targets) : null;
      if (ending === undefined && !source) continue;
      const target = source ? graphicOf(moved(source)) : moved(base + ending);
      if (target === (source ? graphicOf(source) : base + ending) && oldDir === newDir) break;
      // A folder that LaTeX looks in by itself does not have to be written.
      const known = folder === oldDir ? newDir : folderAfter(folder, targets, moved);
      const next =
        folder !== oldDir && inFolder(target, known)
          ? target.slice(known ? known.length + 1 : 0)
          : relative(newDir, target);
      const omitted = source ? !/\.pdf$/i.test(written) && ".pdf" : ending;
      change(omitted && next.endsWith(omitted) ? next.slice(0, -omitted.length) : next);
      break;
    }
  }
  return changes;
}

/** Where a folder is after a move. It moved if everything in it did, and to the same place. */
function folderAfter(folder: string, files: Set<string>, moved: (path: string) => string) {
  const inside = [...files].filter((f) => f.startsWith(`${folder}/`));
  const now = new Set(inside.map((f) => moved(f).slice(0, folder.length - f.length)));
  const [only] = now;
  return now.size === 1 && only ? only : folder;
}
