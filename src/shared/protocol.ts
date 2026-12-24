import type { Manifest } from "./doc.js";

export type Role = "owner" | "editor" | "viewer";

export interface Me {
  id: string;
  name: string;
  email: string;
  image: string | null;
}

/** A button on the sign-in page. */
export interface SignInProvider {
  id: string;
  name: string;
}

/** What a person has chosen for themselves, on every device. */
export interface Settings {
  /** Tidy up the source on Ctrl+S and when leaving a file. */
  formatOnSave: boolean;
}

export interface Person {
  id: string;
  name: string;
  email: string;
  image: string | null;
}

export interface ProjectSummary {
  id: string;
  name: string;
  title: string | null;
  role: Role;
  owner: { id: string; name: string };
  folderId: string | null;
  isTemplate: boolean;
  shared: boolean;
  description: string;
  memberCount: number;
  editedAt: string;
  /** Changes with the picture, for the thumbnail's address. Null: no picture yet. */
  thumbnail: string | null;
  trashedAt: string | null;
}

export interface Folder {
  id: string;
  parentId: string | null;
  name: string;
}

export interface Starter {
  slug: string;
  name: string;
  description: string;
}

export interface Library {
  /** Whether this server compiles LaTeX. */
  latex: boolean;
  projects: ProjectSummary[];
  templates: ProjectSummary[];
  folders: Folder[];
  starters: Starter[];
}

export interface VersionInfo {
  id: string;
  kind: "auto" | "named" | "restore" | "agent";
  name: string | null;
  createdAt: string;
  authors: string[];
}
export interface VersionDetail extends VersionInfo {
  manifest: Manifest;
}

export interface Diagnostic {
  /** Null for errors outside the project, such as in a package. */
  fileId: string | null;
  path: string;
  severity: "error" | "warning" | "info";
  message: string;
  from: { line: number; character: number };
  to: { line: number; character: number };
}

export interface CompletionItem {
  label: string;
  /** LSP CompletionItemKind. */
  kind?: number;
  detail?: string;
  documentation?: string;
  sortText?: string;
  filterText?: string;
  insert: string;
  snippet: boolean;
  /** Characters before and after the cursor that the completion replaces. */
  before: number;
  after: number;
  /** Ask for the next completion right after inserting this one. */
  retrigger: boolean;
}

/**
 * The project socket. Binary frames carry Yjs: byte 0 is SYNC or AWARENESS.
 * Text frames carry these requests and events as JSON.
 */
export const SYNC = 0;
export const AWARENESS = 1;

/** Cursor as [file id, Yjs relative position (base64)], so concurrent edits do not shift it. */
export interface Requests {
  complete: { params: { fileId: string; pos: string }; result: CompletionItem[] };
  hover: { params: { fileId: string; pos: string }; result: string | null };
  signature: {
    params: { fileId: string; pos: string };
    result: { label: string; active: [number, number] | null; doc: string | null } | null;
  };
  definition: {
    params: { fileId: string; pos: string };
    result: { fileId: string; line: number; character: number } | null;
  };
  /** `base` is the text that was formatted. It may have changed since. */
  format: { params: { fileId: string }; result: { base: string; text: string } | null };
  /** Scrolls this user's preview to the cursor. */
  reveal: { params: { fileId: string; pos: string }; result: null };
  /** Draws a piece of Typst code as if it stood in a file in `folder`. One at a time. */
  draw: { params: { folder: string; source: string }; result: { svg: string } | { error: string } };
  /** Answered once all changes sent before it are part of the project. */
  sync: { params: null; result: null };
}
export type RequestName = keyof Requests;

export type ServerEvent =
  | {
      event: "hello";
      role: Role;
      connection: string;
      name: string;
      /** Whether this server compiles LaTeX. */
      latex: boolean;
    }
  | { event: "renamed"; name: string }
  | { event: "diagnostics"; items: Diagnostic[] }
  /**
   * The preview (re)started. The page must be loaded again when `key` changes.
   * "broken": the document has mistakes and no pages yet. "unavailable": this
   * server does not have what the document needs.
   */
  | {
      event: "preview";
      state: "starting" | "ready" | "none" | "failed" | "broken" | "unavailable";
      key: string;
    }
  /** For documents that are compiled as a whole. "outdated": the pages are from before a mistake. */
  | { event: "build"; running: boolean; outdated: boolean }
  /** The user clicked in the preview: go to this place in the source. */
  | { event: "goto"; fileId: string; line: number; character: number }
  | { event: "versions" }
  | { event: "closed"; reason: string };
