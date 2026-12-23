import type { DiagramSource } from "../../shared/diagrams";

/** What is wrong with a diagram's source, and where. */
export interface Problem {
  message: string;
  /** From 0, as the editor counts. Null if the package does not say. */
  line: number | null;
  character: number;
}

/** Finds the place in what a diagram package complains about. Each has its own way to say it. */
export function readProblem(id: DiagramSource["id"], error: string): Problem {
  const said = (error.split(/\n\s*┌─/)[0] ?? error)
    .replace(/^[\s\S]*?error:\s*/, "")
    .replace(/^(?:panicked|plugin errored) with:\s*/, "")
    .trim();
  const at = (
    message: string,
    line?: string | number,
    character: string | number = 0,
  ): Problem => ({
    message: sentence(message),
    line: line === undefined ? null : Math.max(0, Number(line)),
    character: Math.max(0, Number(character)),
  });
  if (id === "mermaid") {
    if (/^No Mermaid diagram type/.test(said))
      return at("The first line has to name the kind of diagram, such as flowchart LR.", 0);
    const m = /^(\d+):(\d+):\s*(?:Diagram parse error \([^)]*\):\s*)?([\s\S]+)/.exec(said);
    if (m) return at(m[3] ?? "", Number(m[1]) - 1, Number(m[2]) - 1);
  }
  if (id === "graphviz") {
    const m = /(syntax error) in line (\d+)\s*([^\n]*)/.exec(said);
    if (m) {
      const [, , line, near = ""] = m;
      return at(
        /missing endquote/.test(near)
          ? "A quotation mark is missing."
          : `This does not fit here${near ? ` (${near})` : ""}.`,
        Number(line) - 1,
      );
    }
    return at(said.replace(/^Diagraph error:\s*/, "").replace(/^Error:\s*/, ""));
  }
  if (id === "d2") {
    const m = /start: \{line: (\d+), column: (\d+).*?message: "((?:\\.|[^"\\])*)"/s.exec(said);
    if (m) return at((m[3] ?? "").replace(/\\(.)/g, "$1"), m[1], m[2]);
    return at(said.replace(/^Error:\s*/, ""));
  }
  if (id === "wavedrom") {
    const m = /JSON5: (.+?) at (\d+):(\d+)/.exec(said);
    if (m) return at(m[1] ?? "", Number(m[2]) - 1, Number(m[3]) - 1);
    if (/missing root node/.test(said))
      return at("There is nothing to draw. A diagram begins with { signal: [ … ] }.");
  }
  return at((said.split("\n")[0] ?? said).replace(/^(?:Uncaught )?\w*Error:\s*/, ""));
}
const sentence = (s: string) => {
  const t = s.trim().slice(0, 300);
  return t && t.charAt(0).toUpperCase() + t.slice(1) + (/[.!?…]$/.test(t) ? "" : ".");
};

/** The line that a problem marks. Behind the last line, it is the last one with content. */
export function markOf(problem: Problem, text: string) {
  if (problem.line === null) return null;
  const lines = text.split("\n");
  let line = Math.min(problem.line, lines.length - 1);
  while (line > 0 && !lines[line]?.trim()) line--;
  const l = lines[line] ?? "";
  const start = l.search(/\S|$/);
  const from = line === problem.line && problem.character < l.length ? problem.character : start;
  return {
    from: { line, character: Math.max(from, start) },
    to: { line, character: l.trimEnd().length },
  };
}
