import { randomBytes, randomUUID } from "node:crypto";
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import {
  addedBytes,
  cleanPath,
  extension,
  type FileEntry,
  isTextPath,
  type Language,
  languageOf,
  listFiles,
  mainFile,
  metaMap,
  setText,
} from "../../shared/doc.js";
import { blankLatex, hasDocumentClass } from "../../shared/latex.js";
import type { Library, Person, ProjectSummary, Role } from "../../shared/protocol.js";
import type { Db } from "../db/index.js";
import {
  blob,
  folder,
  placement,
  project,
  projectMember,
  shareLink,
  user,
} from "../db/schema/index.js";
import { notFound, UserError } from "../errors.js";
import { Edit, type Room } from "../rooms/room.js";
import type { Rooms } from "../rooms/rooms.js";
import {
  buildState,
  type Content,
  contentOf,
  guessMain,
  hashOf,
  MAX_FILE,
  MAX_FILES,
  MAX_PROJECT,
  MAX_TEXT,
  newEntry,
  normalizeText,
} from "./content.js";
import { followMoves, followMovesInLatex } from "./references.js";
import type { Starters } from "./starters.js";
import type { Universe } from "./universe.js";

export interface Actor {
  userId: string;
  /** Shown in the version history, e.g. "Claude (for Gioia)". */
  label: string;
}

export type Source =
  | { from: "blank"; language?: Language | undefined }
  | { from: "starter"; slug: string }
  | { from: "project"; id: string }
  | { from: "universe"; name: string }
  | { from: "files"; files: Map<string, Content>; main?: string | null };

const RANK: Record<Role, number> = { viewer: 0, editor: 1, owner: 2 };

export class Projects {
  constructor(
    private readonly db: Db,
    readonly rooms: Rooms,
    private readonly starters: Starters,
    private readonly universe: Universe,
    /** Whether people can look each other up by name. Not if everyone can sign up. */
    private readonly searchable: boolean,
  ) {}

  // ── Access ─────────────────────────────────────────────────────────────

  async roleOf(userId: string, id: string): Promise<Role | null> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const [p] = await this.db
      .select({
        ownerId: project.ownerId,
        role: projectMember.role,
        open: sql<boolean>`${project.isTemplate} and ${project.shared}`,
        trashedAt: project.trashedAt,
      })
      .from(project)
      .leftJoin(
        projectMember,
        and(eq(projectMember.projectId, project.id), eq(projectMember.userId, userId)),
      )
      .where(eq(project.id, id));
    if (!p) return null;
    if (p.ownerId === userId) return "owner";
    if (p.trashedAt) return null;
    return p.role ?? (p.open ? "viewer" : null);
  }

  /** The user's role, or an error if it is not enough. */
  async need(userId: string, id: string, role: Role): Promise<Role> {
    const have = await this.roleOf(userId, id);
    if (!have) throw notFound();
    if (RANK[have] < RANK[role])
      throw new UserError(
        403,
        role === "owner" ? "Only the owner can do this." : "You can only view this project.",
      );
    return have;
  }

  /** Closes open editors after someone's access changed. */
  private async kick(id: string, reason: string, userId?: string) {
    const room = await this.rooms.peek(id);
    room?.disconnect((c) => (userId ? c.userId === userId : true), reason);
  }

  // ── The library ────────────────────────────────────────────────────────

  async library(userId: string): Promise<Library> {
    const members = this.db
      .select({ projectId: projectMember.projectId, n: count().as("n") })
      .from(projectMember)
      .groupBy(projectMember.projectId)
      .as("members");
    const rows = await this.db
      .select({
        id: project.id,
        name: project.name,
        title: project.title,
        ownerId: project.ownerId,
        ownerName: user.name,
        role: projectMember.role,
        folderId: placement.folderId,
        isTemplate: project.isTemplate,
        shared: project.shared,
        description: project.description,
        memberCount: members.n,
        editedAt: project.editedAt,
        thumbnailAt: project.thumbnailAt,
        trashedAt: project.trashedAt,
      })
      .from(project)
      .innerJoin(user, eq(user.id, project.ownerId))
      .leftJoin(members, eq(members.projectId, project.id))
      .leftJoin(
        projectMember,
        and(eq(projectMember.projectId, project.id), eq(projectMember.userId, userId)),
      )
      .leftJoin(placement, and(eq(placement.projectId, project.id), eq(placement.userId, userId)))
      .where(
        or(
          eq(project.ownerId, userId),
          and(
            isNull(project.trashedAt),
            or(
              isNotNull(projectMember.userId),
              and(eq(project.isTemplate, true), eq(project.shared, true)),
            ),
          ),
        ),
      )
      .orderBy(desc(project.editedAt));
    const all = rows.map(
      (r): ProjectSummary => ({
        id: r.id,
        name: r.name,
        title: r.title,
        role: r.ownerId === userId ? "owner" : (r.role ?? "viewer"),
        owner: { id: r.ownerId, name: r.ownerName },
        folderId: r.folderId,
        isTemplate: r.isTemplate,
        shared: r.shared,
        description: r.description,
        memberCount: (r.memberCount ?? 0) + 1,
        editedAt: r.editedAt.toISOString(),
        thumbnail: r.thumbnailAt ? String(r.thumbnailAt.getTime()) : null,
        trashedAt: r.trashedAt?.toISOString() ?? null,
      }),
    );
    const folders = await this.db
      .select({ id: folder.id, parentId: folder.parentId, name: folder.name })
      .from(folder)
      .where(eq(folder.userId, userId))
      .orderBy(asc(sql`lower(${folder.name})`));
    return {
      projects: all.filter((p) => !p.isTemplate),
      templates: all.filter((p) => p.isTemplate),
      folders,
      starters: await this.starters.list(),
      latex: this.starters.hasLatex,
    };
  }

  async summary(userId: string, id: string): Promise<ProjectSummary> {
    const l = await this.library(userId);
    const p = [...l.projects, ...l.templates].find((x) => x.id === id);
    if (!p) throw notFound();
    return p;
  }

  async create(
    actor: Actor,
    o: {
      name: string;
      source: Source;
      folderId?: string | null;
      template?: { description: string; shared: boolean };
    },
  ): Promise<string> {
    const name = projectName(o.name);
    if (o.folderId) await this.ownFolder(actor.userId, o.folderId);
    let files: Map<string, Content>;
    let main: string | null = null;
    let copyFrom: string | null = null;
    if (o.source.from === "blank")
      files = new Map<string, Content>([
        o.source.language === "latex"
          ? ["main.tex", { kind: "text", text: blankLatex(name) }]
          : ["main.typ", { kind: "text", text: "" }],
      ]);
    else if (o.source.from === "starter") files = await this.starters.files(o.source.slug);
    else if (o.source.from === "universe")
      ({ files, main } = await this.universe.files(o.source.name));
    else if (o.source.from === "files") {
      files = o.source.files;
      main = o.source.main ?? null;
    } else {
      const { id } = o.source;
      await this.need(actor.userId, id, "viewer");
      copyFrom = id;
      ({ files, main } = await this.rooms.use(id, async (room) => {
        const list = listFiles(room.doc);
        return {
          main: mainFile(room.doc, list)?.path ?? null,
          files: new Map(
            list.map((f): [string, Content] => [
              f.path,
              f.kind === "text"
                ? { kind: "text", text: room.text(f.id)?.toString() ?? "" }
                : f.kind === "blob"
                  ? { kind: "ref", hash: f.hash ?? "", size: f.size ?? 0 }
                  : { kind: "folder" },
            ]),
          ),
        };
      }));
    }
    const { state, blobs } = buildState(files, main ?? guessMain(files));
    const refs = [...files.values()].flatMap((c) => (c.kind === "ref" ? [c.hash] : []));
    const id = await this.db.transaction(async (tx) => {
      const [p] = await tx
        .insert(project)
        .values({
          ownerId: actor.userId,
          name,
          state,
          editedBy: actor.userId,
          pendingAuthors: [actor.label],
          ...(o.template
            ? {
                isTemplate: true,
                description: o.template.description.trim().slice(0, 300),
                shared: o.template.shared,
              }
            : {}),
        })
        .returning({ id: project.id });
      if (!p) throw new Error("insert failed");
      for (const [hash, data] of blobs)
        await tx.insert(blob).values({ projectId: p.id, hash, size: data.length, data });
      if (copyFrom && refs.length)
        await tx.execute(sql`
          insert into ${blob} (project_id, hash, size, data)
          select ${p.id}, hash, size, data from ${blob}
          where ${eq(blob.projectId, copyFrom)} and ${inArray(blob.hash, refs)}
          on conflict do nothing`);
      if (o.folderId)
        await tx
          .insert(placement)
          .values({ userId: actor.userId, projectId: p.id, folderId: o.folderId });
      return p.id;
    });
    // Draws the first page, so the project does not start out as an empty sheet.
    void this.rooms.use(id, (room) => room.updateThumbnail()).catch(() => {});
    return id;
  }

  async rename(userId: string, id: string, name: string) {
    await this.need(userId, id, "editor");
    const clean = projectName(name);
    await this.db.update(project).set({ name: clean }).where(eq(project.id, id));
    const room = await this.rooms.peek(id);
    if (room) {
      room.name = clean;
      room.sendAll({ event: "renamed", name: clean });
    }
  }

  async setTemplate(userId: string, id: string, o: { description?: string; shared?: boolean }) {
    await this.need(userId, id, "owner");
    await this.db
      .update(project)
      .set({
        ...(o.description !== undefined ? { description: o.description.trim().slice(0, 300) } : {}),
        ...(o.shared !== undefined ? { shared: o.shared } : {}),
      })
      .where(and(eq(project.id, id), eq(project.isTemplate, true)));
    if (o.shared === false) {
      const room = await this.rooms.peek(id);
      if (room)
        for (const c of [...room.connections.values()])
          if (!(await this.roleOf(c.userId, id)))
            room.disconnect((x) => x.id === c.id, "This template is no longer shared.");
    }
  }

  async setTrashed(userId: string, id: string, trashed: boolean) {
    await this.need(userId, id, "owner");
    await this.db
      .update(project)
      .set({ trashedAt: trashed ? new Date() : null })
      .where(eq(project.id, id));
    if (trashed) await this.kick(id, "This project was moved to the trash.");
  }

  /** Only from the trash, so nothing is gone after a single click. */
  async deleteForever(userId: string, id: string) {
    await this.need(userId, id, "owner");
    const gone = await this.db
      .delete(project)
      .where(and(eq(project.id, id), isNotNull(project.trashedAt)))
      .returning({ id: project.id });
    if (!gone.length) throw new UserError(409, "Move the project to the trash first.");
  }

  async thumbnail(userId: string, id: string) {
    await this.need(userId, id, "viewer");
    const [p] = await this.db
      .select({ thumbnail: project.thumbnail })
      .from(project)
      .where(eq(project.id, id));
    return p?.thumbnail ?? null;
  }

  // ── Folders ────────────────────────────────────────────────────────────

  private async ownFolder(userId: string, id: string) {
    const [f] = await this.db
      .select()
      .from(folder)
      .where(and(eq(folder.id, id), eq(folder.userId, userId)));
    if (!f) throw notFound("folder");
    return f;
  }

  async createFolder(userId: string, name: string, parentId: string | null) {
    if (parentId) await this.ownFolder(userId, parentId);
    const [f] = await this.db
      .insert(folder)
      .values({ userId, name: folderName(name), parentId })
      .returning({ id: folder.id });
    if (!f) throw new Error("insert failed");
    return f.id;
  }

  async updateFolder(userId: string, id: string, o: { name?: string; parentId?: string | null }) {
    await this.ownFolder(userId, id);
    if (o.parentId) {
      let at: string | null = o.parentId;
      for (let depth = 0; at; depth++) {
        if (at === id || depth > 50) throw new UserError(409, "A folder can't be inside itself.");
        at = (await this.ownFolder(userId, at)).parentId;
      }
    }
    await this.db
      .update(folder)
      .set({
        ...(o.name !== undefined ? { name: folderName(o.name) } : {}),
        ...(o.parentId !== undefined ? { parentId: o.parentId } : {}),
      })
      .where(eq(folder.id, id));
  }

  /** Removes a folder. What was in it moves one level up. */
  async deleteFolder(userId: string, id: string) {
    const f = await this.ownFolder(userId, id);
    await this.db.transaction(async (tx) => {
      await tx.update(folder).set({ parentId: f.parentId }).where(eq(folder.parentId, id));
      if (f.parentId)
        await tx.update(placement).set({ folderId: f.parentId }).where(eq(placement.folderId, id));
      await tx.delete(folder).where(eq(folder.id, id));
    });
  }

  /** The library folder with a path like "Uni/Software Engineering", or null for the top level. */
  async folderAt(userId: string, path: string, create = false): Promise<string | null> {
    const names = folderNames(path);
    if (!names.length) return null;
    const all = new Map(
      (await this.db.select().from(folder).where(eq(folder.userId, userId))).map((f) => [f.id, f]),
    );
    const wanted = names.join("/").toLowerCase();
    for (const f of all.values()) if (folderPath(all, f.id).toLowerCase() === wanted) return f.id;
    if (!create) throw new UserError(404, `There is no folder "${names.join("/")}".`);
    const parent = await this.folderAt(userId, names.slice(0, -1).join("/"), true);
    return this.createFolder(userId, names.at(-1) ?? "", parent);
  }

  /** Moves or renames a library folder, with everything in it. */
  async moveFolder(userId: string, from: string, to: string) {
    const id = await this.folderAt(userId, from);
    const names = folderNames(to);
    const name = names.at(-1);
    if (!id || !name) throw new UserError(422, "Give the folder a name.");
    const [src, dest] = [folderNames(from), names].map((n) => `${n.join("/")}/`.toLowerCase());
    if (src !== dest && dest?.startsWith(src ?? ""))
      throw new UserError(409, "A folder can't be inside itself.");
    const taken = await this.folderAt(userId, to).catch(() => null);
    if (taken && taken !== id) throw new UserError(409, `"${names.join("/")}" already exists.`);
    const parentId = await this.folderAt(userId, names.slice(0, -1).join("/"), true);
    await this.updateFolder(userId, id, { name, parentId });
  }

  async place(userId: string, projectId: string, folderId: string | null) {
    await this.need(userId, projectId, "viewer");
    if (!folderId) {
      await this.db
        .delete(placement)
        .where(and(eq(placement.userId, userId), eq(placement.projectId, projectId)));
      return;
    }
    await this.ownFolder(userId, folderId);
    await this.db
      .insert(placement)
      .values({ userId, projectId, folderId })
      .onConflictDoUpdate({
        target: [placement.userId, placement.projectId],
        set: { folderId },
      });
  }

  // ── Sharing ────────────────────────────────────────────────────────────

  async sharing(userId: string, id: string) {
    const role = await this.need(userId, id, "viewer");
    const person = { id: user.id, name: user.name, email: user.email, image: user.image };
    const [owner] = await this.db
      .select(person)
      .from(project)
      .innerJoin(user, eq(user.id, project.ownerId))
      .where(eq(project.id, id));
    const members = await this.db
      .select({ ...person, role: projectMember.role })
      .from(projectMember)
      .innerJoin(user, eq(user.id, projectMember.userId))
      .where(eq(projectMember.projectId, id))
      .orderBy(asc(user.name));
    const links =
      role === "viewer"
        ? []
        : await this.db
            .select({ role: shareLink.role, token: shareLink.token })
            .from(shareLink)
            // An editor may hand on what they have, and no more is possible.
            .where(eq(shareLink.projectId, id));
    return { owner, members, links, searchable: this.searchable };
  }

  /** People who have used Galley before, for the share dialog. */
  async people(userId: string, query: string): Promise<Person[]> {
    const q = `%${query.trim().replace(/[\\%_]/g, "\\$&")}%`;
    const match = this.searchable
      ? or(sql`${user.name} ilike ${q}`, sql`${user.email} ilike ${q}`)
      : eq(user.email, query.trim().toLowerCase());
    return this.db
      .select({ id: user.id, name: user.name, email: user.email, image: user.image })
      .from(user)
      .where(and(ne(user.id, userId), match))
      .orderBy(asc(user.name))
      .limit(8);
  }

  async setMember(userId: string, id: string, memberId: string, role: "editor" | "viewer" | null) {
    const mine = await this.need(userId, id, "viewer");
    // Anyone can leave; editors can invite; only the owner changes or removes others.
    const [existing] = await this.db
      .select({ role: projectMember.role })
      .from(projectMember)
      .where(and(eq(projectMember.projectId, id), eq(projectMember.userId, memberId)));
    const leaving = role === null && memberId === userId;
    if (!leaving && (mine === "viewer" || (existing && mine !== "owner")))
      throw new UserError(403, "Only the owner can do this.");
    const [p] = await this.db
      .select({ ownerId: project.ownerId })
      .from(project)
      .where(eq(project.id, id));
    if (memberId === p?.ownerId) throw new UserError(409, "The owner always has full access.");
    if (role === null) {
      await this.db
        .delete(projectMember)
        .where(and(eq(projectMember.projectId, id), eq(projectMember.userId, memberId)));
      await this.db
        .delete(placement)
        .where(and(eq(placement.projectId, id), eq(placement.userId, memberId)));
    } else {
      const [known] = await this.db.select({ id: user.id }).from(user).where(eq(user.id, memberId));
      if (!known) throw notFound("person");
      await this.db
        .insert(projectMember)
        .values({ projectId: id, userId: memberId, role })
        .onConflictDoUpdate({
          target: [projectMember.projectId, projectMember.userId],
          set: { role },
        });
    }
    if (existing && existing.role !== role)
      await this.kick(
        id,
        role
          ? "Your access to this project changed."
          : "You no longer have access to this project.",
        memberId,
      );
  }

  /** Turns a link on (with a new address) or off. */
  async setLink(userId: string, id: string, role: "editor" | "viewer", on: boolean) {
    await this.need(userId, id, "owner");
    await this.db
      .delete(shareLink)
      .where(and(eq(shareLink.projectId, id), eq(shareLink.role, role)));
    if (!on) return null;
    const token = randomBytes(18).toString("base64url");
    await this.db.insert(shareLink).values({ projectId: id, role, token });
    return token;
  }

  async join(userId: string, token: string) {
    const [link] = await this.db
      .select({ projectId: shareLink.projectId, role: shareLink.role, ownerId: project.ownerId })
      .from(shareLink)
      .innerJoin(project, eq(project.id, shareLink.projectId))
      .where(and(eq(shareLink.token, token), isNull(project.trashedAt)));
    if (!link)
      throw new UserError(
        404,
        "This link no longer works. Ask the owner of the project for a new one.",
      );
    if (link.ownerId !== userId)
      await this.db
        .insert(projectMember)
        .values({ projectId: link.projectId, userId, role: link.role })
        .onConflictDoUpdate({
          target: [projectMember.projectId, projectMember.userId],
          set: { role: link.role },
          // A view link never takes editing rights away.
          setWhere: sql`${projectMember.role} = 'viewer'`,
        });
    return link.projectId;
  }

  // ── Files ──────────────────────────────────────────────────────────────

  private find(room: Room, path: string): FileEntry {
    const clean = cleanPath(path);
    const f = listFiles(room.doc).find((x) => x.path === clean);
    if (!f) throw new UserError(404, `There is no file "${path}".`);
    return f;
  }

  private freePath(room: Room, raw: string, ignore = new Set<string>()) {
    const path = cleanPath(raw);
    if (!path) throw new UserError(422, `"${raw.slice(0, 100)}" is not a valid file name.`);
    const files = listFiles(room.doc).filter((f) => !ignore.has(f.id));
    if (files.length >= MAX_FILES) throw new UserError(413, "A project can have up to 1000 files.");
    const lower = path.toLowerCase();
    for (const f of files) {
      if (f.path.toLowerCase() === lower) throw new UserError(409, `"${path}" already exists.`);
      // Implicit folders count, too: "a" cannot be a file next to "a/b.typ".
      if (f.kind !== "folder" && lower.startsWith(`${f.path.toLowerCase()}/`))
        throw new UserError(409, `"${f.path}" is a file, so nothing can be inside it.`);
      if (f.path.toLowerCase().startsWith(`${lower}/`))
        throw new UserError(409, `There is already a folder "${path}".`);
    }
    return path;
  }

  createEntry(room: Room, by: Actor, path: string, text: string | null) {
    const clean = this.freePath(room, path);
    if (text !== null && !isTextPath(clean))
      throw new UserError(
        422,
        extension(clean)
          ? `Files ending in .${extension(clean)} can be uploaded, but not created here.`
          : "Add a file ending, such as .typ or .bib.",
      );
    if (text !== null && text.length > MAX_TEXT)
      throw new UserError(413, "Text files can be up to 2 MB.");
    const id = randomUUID();
    const content: Content =
      text === null ? { kind: "folder" } : { kind: "text", text: normalizeText(text) };
    room.edit(
      new Edit(by),
      (files) => files.set(id, newEntry(clean, content)),
      Buffer.byteLength(text ?? ""),
    );
    return id;
  }

  /**
   * Adds a file, or replaces the content of the one with the same path. With
   * `replaces`, only if the hash of that content is one of these. An empty one
   * stands for a new file.
   */
  async upload(room: Room, by: Actor, rawPath: string, data: Uint8Array, replaces?: string[]) {
    if (data.length > MAX_FILE) throw new UserError(413, "Files can be up to 25 MB.");
    const target = () => {
      const clean = cleanPath(rawPath);
      const existing = listFiles(room.doc).find((f) => f.path === clean);
      const path = existing ? existing.path : this.freePath(room, rawPath);
      if (existing?.kind === "folder") throw new UserError(409, `"${path}" is a folder.`);
      const total = listFiles(room.doc).reduce(
        (n, f) => (f.id === existing?.id ? n : n + (f.size ?? 0)),
        data.length,
      );
      if (total > MAX_PROJECT)
        throw new UserError(413, "A project can hold up to 200 MB of files.");
      return { existing, path };
    };
    // Its content, too: a replacement keeps the id.
    const stamp = (f: FileEntry | undefined) =>
      f && `${f.id} ${f.hash ?? room.text(f.id)?.toString()}`;
    const { existing, path } = target();
    if (replaces && !replaces.includes(existing ? (existing.hash ?? "text") : ""))
      throw new UserError(409, `Someone else changed, moved or deleted "${path}" in the meantime.`);
    const before = stamp(existing);
    const content = contentOf(path, data);
    if (content.kind === "blob") {
      const hash = hashOf(data);
      await this.db
        .insert(blob)
        .values({ projectId: room.id, hash, size: data.length, data })
        .onConflictDoNothing();
      // Others may have changed the files while this one was being stored.
      if (stamp(target().existing) !== before)
        throw new UserError(409, `"${path}" was changed by someone else. Upload it again.`);
    }
    let id = existing?.id ?? randomUUID();
    room.edit(
      new Edit(by),
      (files) => {
        const text = existing?.kind === "text" ? room.text(existing.id) : null;
        if (text && content.kind === "text") setText(text, content.text);
        else if (existing?.kind === "blob" && content.kind === "blob") {
          files.get(existing.id)?.set("hash", hashOf(data));
          files.get(existing.id)?.set("size", data.length);
        } else {
          if (existing) {
            files.delete(existing.id);
            id = randomUUID();
          }
          files.set(id, newEntry(path, content));
        }
      },
      content.kind === "text" ? addedBytes(room.text(existing?.id ?? ""), content.text) : 0,
    );
    return { id, path };
  }

  /** Adds the files of an archive to a folder. Files with the same path are replaced. */
  async unpack(room: Room, by: Actor, folder: string, files: Map<string, Content>) {
    const enc = new TextEncoder();
    let count = 0;
    for (const [p, c] of files) {
      const path = `${folder}${p}`.replace(/^\/+/, "");
      if (c.kind === "folder") {
        if (!listFiles(room.doc).some((f) => f.path === path || f.path.startsWith(`${path}/`)))
          this.createEntry(room, by, path, null);
      } else if (c.kind !== "ref") {
        await this.upload(room, by, path, c.kind === "text" ? enc.encode(c.text) : c.data);
        count++;
      }
    }
    return count;
  }

  /**
   * Renames or moves a file, or a folder with everything in it. Paths to it in
   * the documents change along. Returns how many did.
   */
  move(room: Room, by: Actor, from: string, to: string): number {
    const list = listFiles(room.doc);
    const src = cleanPath(from);
    const affected = list.filter((f) => f.path === src || f.path.startsWith(`${src}/`));
    if (!src || !affected.length) throw new UserError(404, `There is no file "${from}".`);
    const dest = cleanPath(to);
    if (!dest) throw new UserError(422, `"${to.slice(0, 100)}" is not a valid file name.`);
    if (dest === src) return 0;
    if (dest.startsWith(`${src}/`)) throw new UserError(409, "A folder can't be inside itself.");
    const single = affected.length === 1 ? affected[0] : undefined;
    if (single?.kind === "text" && single.path === src && !isTextPath(dest))
      throw new UserError(
        422,
        `Keep the file ending .${extension(src)}, or use another text format.`,
      );
    const ignore = new Set(affected.map((f) => f.id));
    this.freePath(room, dest, ignore);
    const taken = new Set(list.filter((f) => !ignore.has(f.id)).map((f) => f.path.toLowerCase()));
    const next = affected.map((f) => ({ id: f.id, path: dest + f.path.slice(src.length) }));
    for (const n of next) {
      if (!cleanPath(n.path)) throw new UserError(422, `"${n.path}" would be too long.`);
      if (taken.has(n.path.toLowerCase())) throw new UserError(409, `"${n.path}" already exists.`);
    }
    const moved = (path: string) =>
      path === src || path.startsWith(`${src}/`) ? dest + path.slice(src.length) : path;
    const sourceOf = (f: FileEntry) => ({
      path: f.path,
      text: room.text(f.id)?.toString() ?? "",
    });
    const main = mainFile(room.doc, list);
    const edits = list
      .filter((f) => f.kind === "text" && ["typ", "tex", "sty", "cls"].includes(extension(f.path)))
      .map((f) => {
        const text = room.text(f.id);
        const source = sourceOf(f);
        if (extension(f.path) === "typ") return { text, changes: followMoves(source, list, moved) };
        // A document of its own next to the main one has paths of its own.
        const whole =
          main && languageOf(main.path) === "latex" && !hasDocumentClass(source.text)
            ? sourceOf(main)
            : source;
        return { text, changes: followMovesInLatex(source, whole, list, moved) };
      });
    const all = edits.flatMap((e) => e.changes);
    room.edit(
      new Edit(by),
      (files) => {
        for (const n of next) files.get(n.id)?.set("path", n.path);
        for (const { text, changes } of edits)
          for (const c of changes.toReversed()) {
            if (c.to > c.from) text?.delete(c.from, c.to - c.from);
            text?.insert(c.from, c.insert);
          }
      },
      all.reduce((n, c) => n + Buffer.byteLength(c.insert), 0),
    );
    return all.filter((c) => c.to > c.from).length;
  }

  remove(room: Room, by: Actor, path: string) {
    const clean = cleanPath(path);
    const gone = listFiles(room.doc).filter(
      (f) => f.path === clean || f.path.startsWith(`${clean}/`),
    );
    if (!gone.length) throw new UserError(404, `There is no file "${path}".`);
    room.edit(new Edit(by), (files) => {
      for (const f of gone) files.delete(f.id);
    });
  }

  setMain(room: Room, by: Actor, path: string) {
    const f = this.find(room, path);
    if (f.kind !== "text" || !languageOf(f.path))
      throw new UserError(422, "Only .typ and .tex files can be the main file.");
    room.edit(new Edit(by), () => metaMap(room.doc).set("main", f.id));
  }

  /** A file's bytes, for downloads and source archives. */
  async read(room: Room, f: FileEntry): Promise<Uint8Array> {
    if (f.kind === "text") return new TextEncoder().encode(room.text(f.id)?.toString() ?? "");
    return (await room.loadBlob(f.hash ?? "")) ?? new Uint8Array();
  }
  file(room: Room, path: string) {
    return this.find(room, path);
  }
}

const projectName = (raw: string) => {
  const name = raw.replace(/\s+/g, " ").trim().slice(0, 120);
  if (!name) throw new UserError(422, "Give the project a name.");
  return name;
};
const folderNames = (path: string) =>
  path
    .split("/")
    .filter((n) => n.trim())
    .map(folderName);

/** Where a library folder is, such as "Uni/Software Engineering". */
export function folderPath(
  folders: ReadonlyMap<string, { name: string; parentId: string | null }>,
  id: string | null,
): string {
  const f = id ? folders.get(id) : undefined;
  return f ? [folderPath(folders, f.parentId), f.name].filter(Boolean).join("/") : "";
}
const folderName = (raw: string) => {
  const name = raw.replace(/\s+/g, " ").trim().slice(0, 80);
  if (!name) throw new UserError(422, "Give the folder a name.");
  return name;
};
