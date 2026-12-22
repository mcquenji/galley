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

  /** Follows a change to the document that `refuse` has not seen. */
  follow(update: Uint8Array) {
    this.bytes += update.length;
    Y.applyUpdate(this.copy, update);
  }

  /** True if another `more` bytes of changes fit. */
  hasRoom(more: number) {
    if (this.bytes + more <= this.maxState) return true;
    this.bytes = sizeOf(this.doc);
    return this.bytes + more <= this.maxState;
  }

  /** Why a browser's update must not be applied, or null if it is fine. */
  refuse(update: Uint8Array): string | null {
    let problem: string | null = null;
    const check = (t: Y.Transaction) => {
      for (const [type, keys] of t.changed) problem ??= this.problemWith(type, keys);
    };
    if (!this.attempt(update, check)) problem = "unreadable update";
    this.bytes += update.length;
    if (!problem && this.bytes > this.maxState) {
      this.bytes = sizeOf(this.copy);
      // What changes nothing, or makes a full project smaller, is always welcome.
      if (this.bytes > this.maxState && this.bytes > sizeOf(this.doc)) problem = "too much text";
    }
    if (problem) this.reset();
    return problem;
  }

  /** Whether an update holds anything that the document does not have. */
  isNews(update: Uint8Array): boolean {
    const waiting = this.copy.store.pendingStructs;
    let news = false;
    const readable = this.attempt(update, (t) => {
      // Not `changed`: that leaves out what is written into deleted files.
      const known = t.beforeState;
      news ||= t.deleteSet.clients.size > 0;
      for (const [client, clock] of t.afterState) news ||= clock > (known.get(client) ?? 0);
    });
    if (readable && !news && this.copy.store.pendingStructs === waiting) return false;
    this.reset();
    return true;
  }

  private attempt(update: Uint8Array, look: (t: Y.Transaction) => void) {
    this.copy.on("afterTransaction", look);
    try {
      Y.applyUpdate(this.copy, update);
      return true;
    } catch {
      return false;
    } finally {
      this.copy.off("afterTransaction", look);
    }
  }

  private reset() {
    this.copy.destroy();
    this.copy = emptyDoc();
    const state = Y.encodeStateAsUpdate(this.doc);
    this.bytes = state.length;
    Y.applyUpdate(this.copy, state);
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

const sizeOf = (doc: Y.Doc) => Y.encodeStateAsUpdate(doc).length;

/** With the types that it will hold, so changes to them can be told apart from the start. */
function emptyDoc() {
  const doc = new Y.Doc();
  filesMap(doc);
  metaMap(doc);
  return doc;
}
