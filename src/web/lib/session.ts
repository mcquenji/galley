import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import { useSyncExternalStore } from "react";
import * as awarenessProtocol from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";
import * as Y from "yjs";
import { type FileEntry, filesMap, fileText, listFiles, mainFile, metaMap } from "../../shared/doc";
import {
  AWARENESS,
  type Diagnostic,
  type Me,
  type RequestName,
  type Requests,
  type Role,
  type ServerEvent,
  SYNC,
} from "../../shared/protocol";
import { ApiError, api } from "./api";
import { personColor } from "./format";

export interface Peer {
  client: number;
  id: string;
  name: string;
  color: string;
  file: string | null;
}

export interface SessionState {
  status: "connecting" | "online" | "offline";
  /** The first full copy of the project has arrived. */
  loaded: boolean;
  /** Changes that the server has not confirmed yet, so they may exist only in this tab. */
  unsent: boolean;
  role: Role;
  name: string;
  connection: string;
  files: FileEntry[];
  main: FileEntry | null;
  diagnostics: Diagnostic[];
  preview: Extract<ServerEvent, { event: "preview" }>;
  /** How the last run of LaTeX went, if this is a LaTeX document. */
  build: { running: boolean; outdated: boolean };
  /** Whether this server compiles LaTeX. */
  latex: boolean;
  peers: Peer[];
  /** Set when access ended; the editor cannot continue. */
  closed: string | null;
}

type GotoListener = (g: Extract<ServerEvent, { event: "goto" }>) => void;

/** The browser's side of an open project: document, people, and language features. */
export class Session {
  readonly doc = new Y.Doc();
  readonly awareness = new awarenessProtocol.Awareness(this.doc);
  onGoto: GotoListener = () => {};
  onVersions: () => void = () => {};
  private ws: WebSocket | null = null;
  private retry = 0;
  private timer: number | undefined;
  private nextId = 0;
  private stopped = false;
  /** Counts this tab's changes, and up to where the server has confirmed them. */
  private changes = 0;
  private confirmed = 0;
  private confirming = false;
  /** The files that hold unconfirmed changes. */
  readonly unsentFiles = new Set<string>();
  /** The files that this user changed since they were last tidied up. */
  readonly untidy = new Set<string>();
  /** The server has been told what it was missing when this connection began. */
  private answered = false;
  private readonly waiting = new Map<
    number,
    { resolve: (v: never) => void; reject: (e: Error) => void }
  >();
  private readonly listeners = new Set<() => void>();
  private readonly undo = new Map<string, Y.UndoManager>();
  private state: SessionState = {
    status: "connecting",
    loaded: false,
    unsent: false,
    role: "viewer",
    name: "",
    connection: "",
    files: [],
    main: null,
    diagnostics: [],
    preview: { event: "preview", state: "starting", key: "" },
    build: { running: false, outdated: false },
    latex: false,
    peers: [],
    closed: null,
  };

  constructor(
    readonly id: string,
    me: Me,
  ) {
    const color = personColor(me.id);
    this.awareness.setLocalState({
      user: { id: me.id, name: me.name, color, colorLight: `${color}40` },
      file: null,
    });
    this.doc.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin !== this) {
        this.send(SYNC, (e) => syncProtocol.writeUpdate(e, update));
        this.changes++;
        if (!this.state.unsent) this.set({ unsent: true });
        void this.confirm();
      }
    });
    // Text edits do not change the list of files, only edits to the entries do.
    filesMap(this.doc).observeDeep((events, transaction) => {
      if (transaction.origin !== this)
        for (const e of events) {
          this.unsentFiles.add(`${e.path[0]}`);
          if (e.target instanceof Y.Text) this.untidy.add(`${e.path[0]}`);
        }
      if (events.some((e) => !(e.target instanceof Y.Text))) this.readFiles();
    });
    metaMap(this.doc).observe(() => this.readFiles());
    this.awareness.on(
      "update",
      ({ added, updated, removed }: Record<string, number[]>, origin: unknown) => {
        if (origin === "local")
          this.send(AWARENESS, (e) =>
            encoding.writeVarUint8Array(
              e,
              awarenessProtocol.encodeAwarenessUpdate(this.awareness, [this.doc.clientID]),
            ),
          );
        void [added, updated, removed];
        this.readPeers();
      },
    );
    window.addEventListener("online", this.reconnectNow);
    document.addEventListener("visibilitychange", this.reconnectNow);
    this.connect();
  }

  // ── State for React ────────────────────────────────────────────────────

  get = () => this.state;
  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  private set(patch: Partial<SessionState>) {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }
  private readFiles() {
    const files = listFiles(this.doc);
    this.set({ files, main: mainFile(this.doc, files) });
  }
  private readPeers() {
    const peers: Peer[] = [];
    for (const [client, s] of this.awareness.getStates()) {
      const user = (s as { user?: { id?: unknown; name?: unknown; color?: unknown } }).user;
      if (client === this.doc.clientID || typeof user?.name !== "string") continue;
      const id = String(user.id ?? client);
      peers.push({
        client,
        id,
        name: user.name,
        color: personColor(id),
        file: typeof s.file === "string" ? s.file : null,
      });
    }
    const same =
      peers.length === this.state.peers.length &&
      peers.every((p, i) => {
        const o = this.state.peers[i];
        return o?.client === p.client && o.file === p.file && o.name === p.name;
      });
    if (!same) this.set({ peers });
  }

  // ── Connection ─────────────────────────────────────────────────────────

  private connect() {
    if (this.stopped || this.state.closed) return;
    const url = new URL(`/api/projects/${this.id}/socket`, window.location.href);
    url.protocol = url.protocol.replace("http", "ws");
    const ws = new WebSocket(url);
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    this.answered = false;
    let opened = false;
    ws.onopen = () => {
      opened = true;
      this.retry = 0;
      this.set({ status: "online" });
      this.send(SYNC, (e) => syncProtocol.writeSyncStep1(e, this.doc));
      this.send(AWARENESS, (e) =>
        encoding.writeVarUint8Array(
          e,
          awarenessProtocol.encodeAwarenessUpdate(this.awareness, [this.doc.clientID]),
        ),
      );
    };
    ws.onmessage = (e: MessageEvent<ArrayBuffer | string>) => {
      if (typeof e.data === "string") this.onText(JSON.parse(e.data));
      else this.onFrame(new Uint8Array(e.data));
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      for (const w of this.waiting.values()) w.reject(new Error("offline"));
      this.waiting.clear();
      const others = [...this.awareness.getStates().keys()].filter((c) => c !== this.doc.clientID);
      awarenessProtocol.removeAwarenessStates(this.awareness, others, this);
      if (this.stopped || this.state.closed) return;
      this.set({ status: "offline" });
      const wait = Math.min(10_000, 400 * 2 ** this.retry++) * (0.7 + Math.random() * 0.6);
      this.timer = window.setTimeout(() => this.connect(), wait);
      if (!opened) void this.explain(this.retry);
    };
  }

  /** A socket that is turned away does not say why. Without access, trying again is no use. */
  private async explain(attempt: number) {
    const e = await api.get(`/projects/${this.id}`).then(
      () => null,
      (e) => e,
    );
    if (this.stopped || this.ws || this.retry !== attempt) return;
    if (!(e instanceof ApiError) || ![401, 403, 404].includes(e.status)) return;
    window.clearTimeout(this.timer);
    this.set({ closed: e.message });
  }

  private reconnectNow = () => {
    if (this.ws || document.visibilityState === "hidden") return;
    window.clearTimeout(this.timer);
    this.retry = 0;
    this.connect();
  };

  private send(kind: number, write: (e: encoding.Encoder) => void) {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    const e = encoding.createEncoder();
    encoding.writeVarUint(e, kind);
    write(e);
    this.ws.send(encoding.toUint8Array(e) as Uint8Array<ArrayBuffer>);
  }

  /**
   * Asks the server whether it has everything, one question at a time. Changes
   * from before this connection count only once the server's question about
   * them has been answered.
   */
  private async confirm() {
    if (this.confirming || !this.answered || this.confirmed === this.changes) return;
    this.confirming = true;
    const upTo = this.changes;
    const ok = await this.request("sync", null).then(
      () => true,
      () => false,
    );
    this.confirming = false;
    if (!ok) return;
    this.confirmed = upTo;
    if (this.confirmed === this.changes) {
      this.unsentFiles.clear();
      this.set({ unsent: false });
    } else void this.confirm();
  }

  /** Waits until the server has all changes. False if that takes too long. */
  async flush(ms: number) {
    const end = Date.now() + ms;
    while (this.state.unsent && Date.now() < end) await new Promise((r) => setTimeout(r, 30));
    return !this.state.unsent;
  }

  private onFrame(data: Uint8Array) {
    const d = decoding.createDecoder(data);
    const kind = decoding.readVarUint(d);
    if (kind === AWARENESS) {
      awarenessProtocol.applyAwarenessUpdate(this.awareness, decoding.readVarUint8Array(d), this);
      return;
    }
    const reply = encoding.createEncoder();
    encoding.writeVarUint(reply, SYNC);
    const type = syncProtocol.readSyncMessage(d, reply, this.doc, this);
    // The answer to the server's question holds everything it does not have yet.
    if (encoding.length(reply) > 1) {
      this.ws?.send(encoding.toUint8Array(reply) as Uint8Array<ArrayBuffer>);
      this.answered = true;
      void this.confirm();
    }
    if (type === syncProtocol.messageYjsSyncStep2 && !this.state.loaded) {
      this.readFiles();
      this.set({ loaded: true });
    }
  }

  private onText(m: ServerEvent | { id: number; result?: unknown; error?: string }) {
    if ("event" in m) {
      if (m.event === "hello")
        this.set({ role: m.role, connection: m.connection, name: m.name, latex: m.latex });
      else if (m.event === "renamed") this.set({ name: m.name });
      else if (m.event === "diagnostics") this.set({ diagnostics: m.items });
      else if (m.event === "preview") this.set({ preview: m });
      else if (m.event === "build")
        this.set({ build: { running: m.running, outdated: m.outdated } });
      else if (m.event === "goto") this.onGoto(m);
      else if (m.event === "versions") this.onVersions();
      else if (m.event === "closed") this.set({ closed: m.reason, status: "offline" });
      return;
    }
    const w = this.waiting.get(m.id);
    this.waiting.delete(m.id);
    if (m.error !== undefined) w?.reject(new Error(m.error));
    else w?.resolve(m.result as never);
  }

  request<N extends RequestName>(
    method: N,
    params: Requests[N]["params"],
  ): Promise<Requests[N]["result"]> {
    if (this.ws?.readyState !== WebSocket.OPEN) return Promise.reject(new Error("offline"));
    const id = ++this.nextId;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve: resolve as (v: never) => void, reject });
    });
  }

  // ── Editing ────────────────────────────────────────────────────────────

  text(fileId: string) {
    return fileText(this.doc, fileId);
  }
  /** A place in a file that stays put while others type. */
  position(fileId: string, offset: number) {
    const text = this.text(fileId);
    if (!text) throw new Error("no text");
    const bytes = Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(text, offset));
    return { fileId, pos: btoa(String.fromCharCode(...bytes)) };
  }
  /** One undo history per file, kept while the project is open. */
  undoManager(fileId: string) {
    let u = this.undo.get(fileId);
    const text = this.text(fileId);
    if (!u && text) {
      u = new Y.UndoManager(text, { captureTimeout: 400 });
      this.undo.set(fileId, u);
    }
    return u;
  }
  setOpenFile(file: string | null) {
    this.awareness.setLocalStateField("file", file);
  }

  close() {
    this.stopped = true;
    window.clearTimeout(this.timer);
    window.removeEventListener("online", this.reconnectNow);
    document.removeEventListener("visibilitychange", this.reconnectNow);
    this.awareness.destroy();
    this.ws?.close();
    this.doc.destroy();
  }
}

export const useSession = (s: Session) => useSyncExternalStore(s.subscribe, s.get);
