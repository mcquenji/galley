import * as Y from "yjs";
import { filesMap, metaMap } from "../../shared/doc.js";
import { MAX_TEXT } from "../projects/content.js";

type ChangedType = Y.Transaction["changed"] extends Map<infer T, unknown> ? T : never;

/** All text of a project together, with its editing history. */
export const MAX_STATE = 64 * 1024 * 1024;

/**
 * Decides which changes browsers may make. They only write in existing text
 * files; creating, moving and replacing files goes through the server's API.
 * Yjs cannot take an update back, so each one is tried on a copy first.
 */
export class Guard {
  private copy = emptyDoc();
  /** Never less than the real size, which is only measured when it matters. */
  private bytes = 0;

  constructor(
    private readonly doc: Y.Doc,
    private readonly maxState = MAX_STATE,
  ) {}

  /** Follows a change to the document. Those that were checked are in the copy already. */
  follow(update: Uint8Array, checked: boolean) {
    this.bytes += update.length;
    if (!checked) Y.applyUpdate(this.copy, update);
  }

  /** True if another `more` bytes of changes fit. */
  hasRoom(more = 0) {
    if (this.bytes + more <= this.maxState) return true;
    this.bytes = Y.encodeStateAsUpdate(this.doc).length;
    return this.bytes + more <= this.maxState;
  }

  /** Why a browser's update must not be applied, or null if it is fine. */
  refuse(update: Uint8Array): string | null {
    if (!this.hasRoom(update.length)) return "too much text";
    let problem: string | null = null;
    const check = (t: Y.Transaction) => {
      for (const [type, keys] of t.changed) problem ??= this.problemWith(type, keys);
    };
    this.copy.on("afterTransaction", check);
    try {
      Y.applyUpdate(this.copy, update);
    } catch {
      problem = "unreadable update";
    }
    this.copy.off("afterTransaction", check);
    if (problem) {
      this.copy.destroy();
      this.copy = emptyDoc();
      Y.applyUpdate(this.copy, Y.encodeStateAsUpdate(this.doc));
    }
    return problem;
  }

  private problemWith(type: ChangedType, keys: Set<string | null>): string | null {
    const file = type.parent;
    if (
      !(type instanceof Y.Text) ||
      !(file instanceof Y.Map) ||
      file.parent !== filesMap(this.copy)
    )
      return "changes more than text";
    if ([...keys].some((k) => k !== null)) return "changes more than text";
    // A file that someone else has deleted meanwhile: nothing to check.
    if (file.get("text") !== type) return null;
    return type.length > MAX_TEXT ? "a text file can have up to 2 MB" : null;
  }

  destroy() {
    this.copy.destroy();
  }
}

/** With the types that it will hold, so changes to them can be told apart from the start. */
function emptyDoc() {
  const doc = new Y.Doc();
  filesMap(doc);
  metaMap(doc);
  return doc;
}
