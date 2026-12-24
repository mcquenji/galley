import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import * as Y from "yjs";
import {
  addedBytes,
  fileText,
  listFiles,
  type Manifest,
  type ManifestFile,
  mainFile,
  metaMap,
  setText,
} from "../../shared/doc.js";
import type { VersionDetail, VersionInfo } from "../../shared/protocol.js";
import type { Db } from "../db/index.js";
import { blob, project, version } from "../db/schema/index.js";
import { notFound, UserError } from "../errors.js";
import type { Logger } from "../logger.js";
import { Edit, type Room } from "../rooms/room.js";
import type { Rooms } from "../rooms/rooms.js";
import { hashOf, newEntry } from "./content.js";

type Kind = VersionInfo["kind"];

export class Versions {
  private timer: NodeJS.Timeout | undefined;
  private readonly agentSeen = new Map<string, number>();

  constructor(
    private readonly db: Db,
    private readonly rooms: Rooms,
    private readonly log: Logger,
    readonly idleMs: number,
  ) {}

  /** Saves a version of every project that has been left alone for a while. */
  start() {
    this.timer = setInterval(() => {
      void this.sweep().catch((err) => this.log.error({ err }, "saving versions failed"));
    }, 20_000).unref();
  }
  stop() {
    clearInterval(this.timer);
  }

  async sweep(now = new Date()) {
    const idleSince = new Date(now.getTime() - this.idleMs);
    const due = await this.db
      .select({ id: project.id })
      .from(project)
      .where(
        and(
          isNull(project.trashedAt),
          or(isNull(project.versionedAt), sql`${project.editedAt} > ${project.versionedAt}`),
          lt(project.editedAt, idleSince),
        ),
      )
      .orderBy(asc(project.editedAt))
      .limit(50);
    for (const { id } of due)
      await this.rooms
        .use(id, (room) => this.store(room, "auto", null, { idleSince }))
        .catch((err) => this.log.error({ err, project: id }, "saving a version failed"));
    return due.length;
  }

  /** Saves the current state as a version, unless nothing has changed since the last one. */
  async create(
    room: Room,
    kind: Kind,
    name: string | null,
    by?: string,
  ): Promise<VersionInfo | null> {
    return (await this.store(room, kind, name, { by })).created;
  }

  /**
   * The version is made from the very state in the database that is marked as
   * versioned. Edits that arrive meanwhile are saved after it, and are left
   * for the next one.
   */
  private async store(
    room: Room,
    kind: Kind,
    name: string | null,
    o: { by?: string | undefined; idleSince?: Date } = {},
  ): Promise<{ created: VersionInfo | null; checksum: string | null }> {
    await room.save();
    const { created, checksum } = await this.db.transaction(async (tx) => {
      const [p] = await tx
        .select({
          authors: project.pendingAuthors,
          state: project.state,
          editedAt: project.editedAt,
        })
        .from(project)
        .where(eq(project.id, room.id))
        .for("update");
      if (!p) throw notFound();
      // Someone went on writing after the sweep had picked this project.
      if (o.idleSince && p.editedAt >= o.idleSince) return { created: null, checksum: null };
      const doc = new Y.Doc();
      Y.applyUpdate(doc, p.state);
      const { manifest, texts, checksum } = snapshot(doc);
      doc.destroy();
      const [last] = await tx
        .select({ checksum: version.checksum })
        .from(version)
        .where(eq(version.projectId, room.id))
        .orderBy(desc(version.createdAt))
        .limit(1);
      const [t] = await tx
        .execute<{ now: Date }>(sql`select clock_timestamp() as now`)
        .then((r) => r.rows);
      const now = new Date(t?.now ?? Date.now());
      const done = { versionedAt: now, pendingAuthors: [] };
      if (kind !== "named" && last?.checksum === checksum) {
        await tx.update(project).set(done).where(eq(project.id, room.id));
        return { created: null, checksum };
      }
      for (const [hash, data] of texts)
        await tx
          .insert(blob)
          .values({ projectId: room.id, hash, size: data.length, data })
          .onConflictDoNothing();
      const authors = [...new Set([...p.authors, ...(o.by && !p.authors.length ? [o.by] : [])])];
      const [v] = await tx
        .insert(version)
        .values({ projectId: room.id, kind, name, manifest, checksum, authors, createdAt: now })
        .returning();
      await tx.update(project).set(done).where(eq(project.id, room.id));
      return { created: v ?? null, checksum };
    });
    if (created) room.sendAll({ event: "versions" });
    return { created: created ? info(created) : null, checksum };
  }

  async list(projectId: string): Promise<VersionInfo[]> {
    const rows = await this.db
      .select({
        id: version.id,
        kind: version.kind,
        name: version.name,
        createdAt: version.createdAt,
        authors: version.authors,
      })
      .from(version)
      .where(eq(version.projectId, projectId))
      .orderBy(desc(version.createdAt))
      .limit(500);
    return rows.map(info);
  }

  async get(projectId: string, id: string): Promise<VersionDetail> {
    const [v] = await this.db
      .select()
      .from(version)
      .where(and(eq(version.projectId, projectId), eq(version.id, id)));
    if (!v) throw notFound("version");
    return { ...info(v), manifest: v.manifest };
  }

  async rename(projectId: string, id: string, name: string | null) {
    const rows = await this.db
      .update(version)
      .set({ name })
      .where(and(eq(version.projectId, projectId), eq(version.id, id)))
      .returning({ id: version.id });
    if (!rows.length) throw notFound("version");
  }

  async contents(projectId: string, hashes: string[]): Promise<Map<string, Uint8Array>> {
    if (!hashes.length) return new Map();
    const rows = await this.db
      .select({ hash: blob.hash, data: blob.data })
      .from(blob)
      .where(and(eq(blob.projectId, projectId), inArray(blob.hash, [...new Set(hashes)])));
    return new Map(rows.map((r) => [r.hash, r.data]));
  }

  /** Puts the project back to a version. The state before is kept as a version, too. */
  async restore(room: Room, id: string, by: { userId: string | null; label: string }) {
    const v = await this.get(room.id, id);
    const texts = await this.contents(
      room.id,
      Object.values(v.manifest.files).flatMap((f) => (f.kind === "text" && f.hash ? [f.hash] : [])),
    );
    for (const f of Object.values(v.manifest.files))
      if (f.kind === "text" && !texts.has(f.hash ?? ""))
        throw new Error("a version is missing its text");
    await this.keeping(room, by.label, () => {
      const current = new Map(listFiles(room.doc).map((f) => [f.path, f]));
      const textOf = (f: ManifestFile) =>
        new TextDecoder("utf-8", { ignoreBOM: true }).decode(texts.get(f.hash ?? ""));
      let added = 0;
      for (const [path, f] of Object.entries(v.manifest.files))
        if (f.kind === "text")
          added += addedBytes(room.text(current.get(path)?.id ?? ""), textOf(f));
      room.edit(
        new Edit(by),
        (files) => {
          for (const [path, f] of Object.entries(v.manifest.files)) {
            const now = current.get(path);
            const text = f.kind === "text" ? textOf(f) : "";
            if (now && now.kind === f.kind) {
              current.delete(path);
              if (f.kind === "text") {
                const t = room.text(now.id);
                if (t) setText(t, text);
              } else if (f.kind === "blob") {
                files.get(now.id)?.set("hash", f.hash);
                files.get(now.id)?.set("size", f.size);
              }
              continue;
            }
            if (f.kind === "text") files.set(randomUUID(), newEntry(path, { kind: "text", text }));
            else if (f.kind === "folder")
              files.set(randomUUID(), newEntry(path, { kind: "folder" }));
            else
              files.set(
                randomUUID(),
                newEntry(path, { kind: "ref", hash: f.hash ?? "", size: f.size ?? 0 }),
              );
          }
          for (const f of current.values()) files.delete(f.id);
          const main = listFiles(room.doc).find((f) => f.path === v.manifest.main);
          if (main) metaMap(room.doc).set("main", main.id);
        },
        added,
      );
    });
    const when = v.createdAt.slice(0, 16).replace("T", " ");
    return this.create(room, "restore", `Restored: ${v.name ?? `${when} UTC`}`, by.label);
  }

  /** Makes a change of which the history keeps the state before. */
  async keeping(room: Room, label: string, change: () => void) {
    for (let tries = 1; ; tries++) {
      const backup = await this.store(room, "auto", null, { by: label });
      // From the check to the change nothing else runs, so the backup has everything.
      if (backup.checksum === snapshot(room.doc).checksum) return change();
      if (tries === 5)
        throw new UserError(409, "Others are typing right now. Try again in a moment.");
    }
  }

  /** Before an agent starts changing things, keep what was there. */
  async beforeAgent(room: Room, label: string) {
    const last = this.agentSeen.get(room.id) ?? 0;
    this.agentSeen.set(room.id, Date.now());
    if (Date.now() - last < this.idleMs) return;
    await this.create(room, "agent", `Before changes by ${label}`);
  }
}

/** A project as it is kept in a version. */
function snapshot(doc: Y.Doc) {
  const files = listFiles(doc);
  const manifest: Manifest = { main: mainFile(doc, files)?.path ?? null, files: {} };
  const texts = new Map<string, Uint8Array>();
  for (const f of files) {
    if (f.kind === "text") {
      const data = new TextEncoder().encode(fileText(doc, f.id)?.toString() ?? "");
      const hash = hashOf(data);
      texts.set(hash, data);
      manifest.files[f.path] = { kind: "text", hash, size: data.length };
    } else if (f.kind === "blob")
      manifest.files[f.path] = { kind: "blob", hash: f.hash ?? "", size: f.size ?? 0 };
    else manifest.files[f.path] = { kind: "folder" };
  }
  return { manifest, texts, checksum: hashOf(JSON.stringify(manifest)) };
}

const info = (v: {
  id: string;
  kind: Kind;
  name: string | null;
  createdAt: Date;
  authors: string[];
}): VersionInfo => ({
  id: v.id,
  kind: v.kind,
  name: v.name,
  createdAt: v.createdAt.toISOString(),
  authors: v.authors,
});
