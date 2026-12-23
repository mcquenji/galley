import { describe, expect, test } from "vitest";
import type { DiagramSource } from "../../shared/diagrams";
import { numbered } from "./language";
import { markOf, readProblem } from "./problem";
import { suggest } from "./suggest";

/** What is offered where the text has a "§". */
function at(id: DiagramSource["id"], marked: string) {
  const pos = marked.indexOf("§");
  const text = marked.replace("§", "");
  const found = suggest(id, text, pos);
  return (
    found && {
      ...found,
      labels: found.items.map((s) => s.label),
      typed: text.slice(found.from, pos),
    }
  );
}

describe("Mermaid", () => {
  test("starts with the kinds of diagrams", () => {
    expect(at("mermaid", "§")).toMatchObject({ eager: true });
    expect(at("mermaid", "%% note\nseq§")?.labels).toContain("sequenceDiagram");
    expect(at("mermaid", "---\ntitle: x\n---\nfl§")?.labels).toContain("flowchart");
  });
  test("knows directions, arrows, names and shapes of a flowchart", () => {
    expect(at("mermaid", "flowchart §")?.labels).toEqual(["LR", "TB", "RL", "BT"]);
    expect(at("mermaid", "flowchart LR\n  A -§")).toMatchObject({ typed: "-", eager: true });
    expect(at("mermaid", "flowchart LR\n  A -§")?.labels).toContain("-.->");
    const to = at("mermaid", "flowchart LR\n  Idea[Big one] --> Draft\n  Draft --> §");
    expect(to?.labels).toEqual(["Idea", "Draft"]);
    expect(at("mermaid", "flowchart LR\n  A -->|yes| B§")?.typed).toBe("B");
    const shape = at("mermaid", "flowchart LR\n  A[§]");
    expect(shape?.labels).toContain("[(Text)]");
    expect(shape?.to).toBe("flowchart LR\n  A[]".length);
    expect(at("mermaid", "flowchart LR\n  A[some te§xt]")).toBeNull();
    expect(at("mermaid", "flowchart LR\n  sub§")?.labels).toContain("subgraph");
  });
  test("offers what fits the kind", () => {
    expect(at("mermaid", "sequenceDiagram\n  A-§")?.labels).toContain("-->>");
    expect(at("mermaid", "sequenceDiagram\n  A->>B: hel§")).toBeNull();
    expect(at("mermaid", "sequenceDiagram\n  lo§")?.labels).toContain("loop");
    expect(at("mermaid", "erDiagram\n  A |§")?.labels).toContain("||--o{");
    expect(at("mermaid", "classDiagram\n  Animal <§")?.labels).toContain("<|--");
    expect(at("mermaid", "stateDiagram-v2\n  Idle --> §")?.labels).toEqual(["[*]", "Idle"]);
    expect(at("mermaid", "gantt\n  sec§")?.labels).toContain("section");
  });
});

describe("Graphviz", () => {
  test("knows attributes and their values", () => {
    expect(at("graphviz", "digraph {\n  a [§]\n}")).toMatchObject({ eager: true });
    expect(at("graphviz", "digraph {\n  a [sh§]\n}")?.labels).toContain("shape");
    expect(at("graphviz", "digraph {\n  a -> b [§]\n}")?.labels).toContain("arrowhead");
    expect(at("graphviz", "digraph {\n  a -> b [arrowhead=§]\n}")?.labels).toContain("vee");
    expect(at("graphviz", 'digraph {\n  a [label="x", shape=di§]\n}')?.labels).toContain("diamond");
    expect(at("graphviz", "digraph {\n  rankdir=§")?.labels).toContain("LR");
  });
  test("knows the names in use", () => {
    expect(at("graphviz", "digraph {\n  Idea -> Draft\n  Draft -> §\n}")?.labels).toEqual([
      "Idea",
      "Draft",
    ]);
    expect(at("graphviz", "graph {\n  a -§\n}")?.labels).toContain("--");
    expect(at("graphviz", 'digraph {\n  a [label="so§me"]\n}')).toBeNull();
    expect(at("graphviz", "digraph {\n  // so§\n}")?.labels ?? []).not.toContain("box");
  });
});

describe("D2", () => {
  test("knows keys and values", () => {
    expect(at("d2", "a: {shape: §}")).toMatchObject({ eager: true });
    expect(at("d2", "a: {sh§}")?.labels).toContain("shape");
    expect(at("d2", "a.style.§")?.labels).toContain("fill");
    expect(at("d2", "a: {\n  style: {\n    f§\n  }\n}")?.labels).toContain("fill");
    expect(at("d2", "a.style.bold: §")?.labels).toEqual(["true", "false"]);
    expect(at("d2", "direction: ri§")?.labels).toContain("right");
    expect(at("d2", "a: some te§xt")).toBeNull();
    expect(at("d2", "# some te§xt")).toBeNull();
  });
  test("knows arrows and names", () => {
    expect(at("d2", "Browser -§")).toMatchObject({ typed: "-" });
    expect(at("d2", "Browser -> Server: request\nServer -> §")?.labels).toEqual([
      "Browser",
      "Server",
    ]);
  });
});

describe("WaveDrom", () => {
  test("offers what belongs into the brackets", () => {
    expect(at("wavedrom", "{ si§ }")?.labels).toContain("signal");
    expect(at("wavedrom", "{ signal: [§] }")?.labels).toContain("clock");
    expect(at("wavedrom", "{ signal: [{ na§ }] }")?.labels).toContain("name");
    expect(at("wavedrom", '{ signal: [{ name: "a", wa§ }] }')?.labels).toContain("wave");
    expect(at("wavedrom", "{ config: { hs§ } }")?.labels).toContain("hscale");
  });
  test("explains waves, but does not interrupt them", () => {
    expect(at("wavedrom", '{ signal: [{ wave: "§" }] }')).toMatchObject({ eager: true });
    expect(at("wavedrom", '{ signal: [{ wave: "01§" }] }')?.eager).toBeFalsy();
    expect(at("wavedrom", '{ signal: [{ name: "§" }] }')).toBeNull();
  });
});

test("places to fill in are numbered, and the same name is the same place", () => {
  expect(numbered("#{A} --> #{B}: #{A} #{} #{}")).toBe(
    "$#{1:A} --> $#{2:B}: $#{1:A} $#{3:} $#{4:}".replaceAll("$#", "$"),
  );
});

describe("problems", () => {
  const read = (id: DiagramSource["id"], error: string) => readProblem(id, error);
  test("are found in what each package says", () => {
    expect(
      read(
        "mermaid",
        "error: panicked with: 3:18: Diagram parse error (flowchart-v2): Unterminated node label (missing `}`)\n   ┌─ @preview/merman",
      ),
    ).toEqual({ message: "Unterminated node label (missing `}`).", line: 2, character: 17 });
    expect(read("mermaid", "error: panicked with: No Mermaid diagram type detected").line).toBe(0);
    expect(
      read(
        "graphviz",
        "error: plugin errored with: Diagraph error:\nError: syntax error in line 4 near '}'\n\n  ┌─ x",
      ),
    ).toMatchObject({ line: 3, message: "This does not fit here (near '}')." });
    expect(
      read(
        "d2",
        'error: plugin errored with: Error: Parse errors: {errors: [{range: {path: "", start: {line: 3, column: 5, offset: 53}, end: {line: 4, column: 0, offset: 6}}, message: "edge requires a destination"}]}',
      ),
    ).toEqual({ message: "Edge requires a destination.", line: 3, character: 5 });
    expect(
      read(
        "wavedrom",
        "error: plugin errored with: Uncaught SyntaxError: JSON5: invalid character ']' at 3:2\n    at syntaxError",
      ),
    ).toEqual({ message: "Invalid character ']'.", line: 2, character: 1 });
    expect(read("d2", "error: something else\n ┌─ x")).toEqual({
      message: "Something else.",
      line: null,
      character: 0,
    });
  });
  test("mark the rest of the line, or the last line with content", () => {
    const text = "flowchart LR\n  A -->\n\n";
    expect(markOf({ message: "", line: 1, character: 4 }, text)).toEqual({
      from: { line: 1, character: 4 },
      to: { line: 1, character: 7 },
    });
    expect(markOf({ message: "", line: 3, character: 0 }, text)).toEqual({
      from: { line: 1, character: 2 },
      to: { line: 1, character: 7 },
    });
  });
});
