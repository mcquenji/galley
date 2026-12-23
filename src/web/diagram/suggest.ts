import type { DiagramSource } from "../../shared/diagrams";
import { d2 } from "./suggest-d2";
import { graphviz } from "./suggest-graphviz";
import { mermaid } from "./suggest-mermaid";
import { wavedrom } from "./suggest-wavedrom";

import type { Suggester, Suggestions } from "./suggestion";

const SUGGESTERS: Record<DiagramSource["id"], Suggester> = { mermaid, graphviz, d2, wavedrom };

export function suggest(id: DiagramSource["id"], text: string, pos: number): Suggestions | null {
  const lineStart = text.lastIndexOf("\n", pos - 1) + 1;
  const found = SUGGESTERS[id]({ text, pos, before: text.slice(lineStart, pos), lineStart });
  return found?.items.length ? found : null;
}
