import path from "node:path";

export interface Problem {
  /** In the project, or empty if it is not known where. */
  path: string;
  /** Counted from 0. */
  line: number;
  severity: "error" | "warning";
  message: string;
}

const MAX_PROBLEMS = 200;
/** Of brackets inside of brackets. */
const MAX_DEPTH = 1_000;
/** All that `.` does not match. A pattern would try for minutes to get past one of the others. */
const LINE_BREAK = /\r\n|[\n\r\u2028\u2029]/;
/** Lines that stick out less than this are hard to see. In points. */
const OVERFULL = 5;

/** Follow-ups, and what a writer can do nothing about. */
const NOISE =
  /^(?:Emergency stop|==> Fatal error|Label\(s\) may have changed|There were (?:undefined|multiply-defined)|Shell escape (?:feature is not enabled|disabled)|Rerun |Please (?:re)?run |Citation\(s\) may have changed|Some font shapes|Font shape|Size substitutions|Command .* invalid in math mode on input|Unused global option)/i;

/**
 * Finds the errors and warnings in TeX's log. TeX says in which line something
 * happened, but in which file only by the brackets it opens and closes around
 * everything it reads.
 */
export function readLog(
  log: string,
  o: { main: string; relative: (file: string) => string | null },
) {
  const out: Problem[] = [];
  const seen = new Set<string>();
  const add = (p: Problem) => {
    const key = JSON.stringify([p.path, p.line, p.message]);
    if (seen.has(key) || NOISE.test(p.message) || out.length >= MAX_PROBLEMS) return;
    seen.add(key);
    out.push(p);
  };
  const lines = log.split(LINE_BREAK);
  /** For each open bracket: the file being read, or the one that asked for it if it isn't ours. */
  const stack: { file: string; isOwn: boolean }[] = [];
  /** Brackets on top of the ones that are kept. A document can open as many as it likes. */
  let deeper = 0;
  const now = () => stack.at(-1) ?? { file: o.main, isOwn: false };
  const track = (line: string) => {
    for (const m of line.matchAll(/\("([^"]+)"|\(((?:\.{1,2}\/|\/)?[^\s(){}"]+\.\w+)|[()]/g)) {
      if (m[0] === ")") {
        if (deeper) deeper--;
        else stack.pop();
      } else if (stack.length >= MAX_DEPTH) deeper++;
      else {
        const file = m[1] ?? m[2];
        const own = file && o.relative(file);
        // A bracket without a file changes nothing.
        if (own) stack.push({ file: own, isOwn: true });
        else stack.push(file ? { file: now().file, isOwn: false } : now());
      }
    }
  };

  for (let i = 0; i < lines.length && out.length < MAX_PROBLEMS; i++) {
    const line = lines[i] ?? "";
    const error = /^((?:\.{1,2}\/|\/)?[^:]*\.\w+):(\d+): (.+)$/.exec(line);
    const bare = error ? null : /^! (.+)$/.exec(line);
    if (error || bare) {
      let message = (error?.[3] ?? bare?.[1] ?? "")
        .trim()
        .replace(/^(?:LaTeX|Package|Class) Error: /, "");
      message = message.replace(/^Package (\S+) Error: /, "$1: ");
      // What follows shows the source up to the mistake.
      let shown: string | undefined;
      let last = i;
      let line = Number(error?.[2] ?? 1);
      for (let n = i + 1; n < Math.min(lines.length, i + 25); n++) {
        const at = /^l\.(\d+) ?(.*)$/.exec(lines[n] ?? "");
        if (!at) continue;
        shown = at[2];
        if (bare) line = Number(at[1]);
        last = n + 1;
        break;
      }
      const name = /(\\(?:[A-Za-z@]+|.))$/.exec(shown?.trimEnd() ?? "")?.[1];
      if (/^Undefined control sequence\.?$/.test(message) && name)
        message = `Undefined control sequence: ${name}`;
      const file = error?.[1] ? o.relative(error[1]) : null;
      add({
        path: file ?? now().file,
        line: file || (bare && now().isOwn) ? Math.max(0, line - 1) : 0,
        severity: "error",
        message,
      });
      i = last;
      continue;
    }

    const warning = /^(?:LaTeX|LaTeX3|pdfTeX|(?:Package|Class|Module) (\S+)) Warning: ?(.*)$/i.exec(
      line,
    );
    if (warning) {
      let text = warning[2] ?? "";
      for (let next = lines[i + 1]; next?.trim(); next = lines[i + 1]) {
        const more = /^(?:\([^)\s]+\)\s+| {2,})(.*)$/.exec(next);
        if (!more) break;
        text += ` ${more[1]}`;
        i++;
      }
      text = text.replace(/\s+/g, " ");
      const at = / ?on input line (\d+)\.?/.exec(text);
      const message = text.replace(at?.[0] ?? "", "").trim();
      add({
        path: now().file,
        line: at && now().isOwn ? Number(at[1]) - 1 : 0,
        severity: "warning",
        message: warning[1] && !NOISE.test(message) ? `${warning[1]}: ${message}` : message,
      });
      continue;
    }

    const box = /^Overfull \\hbox \(([\d.]+)pt too wide\).*? at lines? (\d+)/.exec(line);
    if (box) {
      if (Number(box[1]) > OVERFULL)
        add({
          path: now().file,
          line: now().isOwn ? Number(box[2]) - 1 : 0,
          severity: "warning",
          message: `Sticks out into the margin by ${Math.round(Number(box[1]))} pt.`,
        });
    }
    if (/^(?:Over|Under)full \\/.test(line)) {
      // The text of that line comes next, with brackets of its own.
      while (lines[i + 1]?.trim()) i++;
      continue;
    }
    track(line);
  }
  return out;
}

/** Errors of BibTeX and Biber. What they did not find, LaTeX reports by itself. */
export function readBibliographyLog(log: string, bibs: string[], main: string): Problem[] {
  const out: Problem[] = [];
  const byName = new Map(bibs.toReversed().map((b) => [path.basename(b), b]));
  const find = (name: string) => byName.get(path.basename(name).replace(/_\d+\.utf8$/, ""));
  for (const line of log.split(LINE_BREAK)) {
    if (out.length >= MAX_PROBLEMS) break;
    const biber = /\bERROR - (.+)$/.exec(line)?.[1];
    if (biber) {
      const at = /^BibTeX subsystem: (\S+), line (\d+), (.+)$/.exec(biber);
      const file = at?.[1] && find(at[1]);
      out.push({
        path: file || main,
        line: file ? Number(at?.[2]) - 1 : 0,
        severity: "error",
        message: at?.[3] ?? biber,
      });
      continue;
    }
    const bibtex = /^(.*?)---line (\d+) of file (.+)$/.exec(line);
    const file = bibtex?.[3] && find(bibtex[3]);
    if (bibtex && file)
      out.push({
        path: file,
        line: Number(bibtex[2]) - 1,
        severity: "error",
        message: bibtex[1] || "This entry can't be read.",
      });
    const missing = /^I couldn't open (?:database|style) file (.+)$/.exec(line);
    if (missing)
      out.push({ path: main, line: 0, severity: "error", message: `There is no ${missing[1]}.` });
  }
  return out;
}

/** The way Typst's command line tool writes them. */
export const describe = (problems: Problem[]) =>
  problems.map((p) => `${p.path}:${p.line + 1}: ${p.severity}: ${p.message}`).join("\n");
