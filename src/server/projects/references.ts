import { typst_lezer } from "codemirror-lang-typst/lezer";
import { baseName, dirName, type FileEntry } from "../../shared/doc.js";

export interface TextChange {
  from: number;
  to: number;
  insert: string;
}

/** Follows a path as Typst does, from the folder of the file it is written in. */
function resolve(dir: string, written: string): string | null {
  const out = written.startsWith("/") || !dir ? [] : dir.split("/");
  for (const part of written.split("/")) {
    if (!part || part === ".") continue;
    if (part !== "..") out.push(part);
    else if (out.pop() === undefined) return null;
  }
  return out.join("/");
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
        const old = resolve(oldDir, written);
        if (!old || !(folder ? folders : targets).has(old)) return;
        const target = moved(old);
        let next = written.startsWith("/") ? `/${target}` : relative(newDir, target);
        if (written.startsWith("./") && !next.startsWith("../")) next = `./${next}`;
        if (folder) next += "/";
        if (resolve(newDir, written) !== target)
          changes.push({ from: from + 1, to: to - 1, insert: next });
        // `import "tools.typ"` alone also names the module after the file.
        const bare = node.parent?.name === "ModuleImport" && !node.nextSibling;
        if (bare && stem(old) !== stem(target) && /^[\p{L}_][\p{L}\p{N}_-]*$/u.test(stem(old)))
          changes.push({ from: to, to, insert: ` as ${stem(old)}` });
      },
    });
  return changes;
}
