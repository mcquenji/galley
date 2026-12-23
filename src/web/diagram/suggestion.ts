/** What can be written at a place in a diagram's source. */
export interface Suggestion {
  label: string;
  /** What it is, in a few words. */
  about?: string;
  /** Replaces the text from `from` on. `#{}` marks the places to fill in. The label if absent. */
  insert?: string;
  /** Something always follows, so the next suggestions appear at once. */
  more?: boolean;
}
export interface Suggestions {
  from: number;
  /** Further than the cursor if a closing bracket is replaced. */
  to?: number;
  items: Suggestion[];
  /** Offered even though nothing has been typed yet. */
  eager?: boolean;
}
export interface Place {
  text: string;
  pos: number;
  /** The line up to the cursor. */
  before: string;
  lineStart: number;
}
export type Suggester = (at: Place) => Suggestions | null;

/** "name: what it is" pairs, which are the bulk of what these languages have. */
export const words = (list: Record<string, string>, more: Partial<Suggestion> = {}) =>
  Object.entries(list).map(([label, about]): Suggestion => ({ label, about, ...more }));

/** Names that occur in the source, without the word at the cursor. */
export function names(text: string, pos: number, taken: Set<string>): Suggestion[] {
  const start = pos - (/[\p{L}\p{N}_]*$/u.exec(text.slice(0, pos))?.[0].length ?? 0);
  const out = new Set<string>();
  for (const m of text.matchAll(/[\p{L}_][\p{L}\p{N}_]*/gu))
    if (m.index !== start && !taken.has(m[0])) out.add(m[0]);
  return [...out].slice(0, 200).map((label) => ({ label }));
}
/** The same text with everything that is not a name blanked out. Places stay the same. */
export const blank = (text: string, ...what: RegExp[]) =>
  what.reduce((t, r) => t.replace(r, (m) => m.replace(/[^\n]/g, " ")), text);
