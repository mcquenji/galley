import { diff } from "@codemirror/merge";
import type * as Y from "yjs";
import type { Session } from "./session";

const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff;
const splits = (s: string, at: number) =>
  at > 0 && isHigh(s.charCodeAt(at - 1)) && isLow(s.charCodeAt(at));

/** Turns a text into another with many small edits, so all cursors stay where they are. */
export function rewrite(text: Y.Text, next: string) {
  const now = text.toString();
  for (const c of diff(now, next, { scanLimit: 2_000 }).toReversed()) {
    // Never cut a surrogate pair in half.
    const before = splits(now, c.fromA) || splits(next, c.fromB) ? 1 : 0;
    const after = splits(now, c.toA) || splits(next, c.toB) ? 1 : 0;
    const from = c.fromA - before;
    const insert = next.slice(c.fromB - before, c.toB + after);
    if (c.toA + after > from) text.delete(from, c.toA + after - from);
    if (insert) text.insert(from, insert);
  }
}

/** Formats a .typ file. Does nothing if its syntax is broken. */
export async function tidy(session: Session, fileId: string, tries = 3): Promise<void> {
  const text = session.text(fileId);
  const r = await session.request("format", { fileId });
  if (!text || session.text(fileId) !== text) return;
  if (r && r.base !== text.toString()) {
    // Someone typed meanwhile: the result belongs to a text that is gone.
    if (tries > 1) return tidy(session, fileId, tries - 1);
    throw new Error("The text kept changing while it was being formatted. Try again.");
  }
  if (r && r.text !== r.base) {
    const history = session.undoManager(fileId);
    history?.stopCapturing();
    session.doc.transact(() => rewrite(text, r.text));
    history?.stopCapturing();
  }
  session.untidy.delete(fileId);
}
