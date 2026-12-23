import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import type { Manifest } from "../../../shared/doc.js";
import { user } from "./auth.js";
import { oauthClient } from "./oauth.js";

const bytea = customType<{ data: Uint8Array; driverData: Buffer }>({
  dataType: () => "bytea",
  toDriver: (v) => Buffer.from(v.buffer, v.byteOffset, v.byteLength),
  fromDriver: (v) => new Uint8Array(v.buffer, v.byteOffset, v.byteLength),
});
const time = (name: string) => timestamp(name, { withTimezone: true });
const id = () => uuid("id").default(sql`pg_catalog.gen_random_uuid()`).primaryKey();
const userRef = (name: string) =>
  uuid(name)
    .notNull()
    .references(() => user.id, { onDelete: "cascade" });
const projectRef = () =>
  uuid("project_id")
    .notNull()
    .references(() => project.id, { onDelete: "cascade" });

/** The last answer from Zitadel about a user's roles. */
export const userAccess = pgTable("user_access", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  roles: text("roles").array().notNull(),
  checkedAt: time("checked_at").notNull(),
});

export const userSettings = pgTable("user_settings", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  formatOnSave: boolean("format_on_save").default(false).notNull(),
});

/** When an agent last used the MCP server, per user and app. */
export const oauthUsage = pgTable(
  "oauth_usage",
  {
    userId: userRef("user_id"),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    lastUsedAt: time("last_used_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.clientId] })],
);

/**
 * A project, or a template: templates are projects that are copied instead of
 * opened, so they can be edited like any other document.
 */
export const project = pgTable(
  "project",
  {
    id: id(),
    ownerId: userRef("owner_id"),
    name: text("name").notNull(),
    isTemplate: boolean("is_template").notNull().default(false),
    /** For templates: a line about what it is for, and whether everyone may use it. */
    description: text("description").notNull().default(""),
    shared: boolean("shared").notNull().default(false),
    /** The Yjs document with every text file, the file tree and the main file. */
    state: bytea("state").notNull(),
    /** The title set in the document, as of the last successful compile. */
    title: text("title"),
    thumbnail: bytea("thumbnail"),
    thumbnailAt: time("thumbnail_at"),
    createdAt: time("created_at").defaultNow().notNull(),
    editedAt: time("edited_at").defaultNow().notNull(),
    editedBy: uuid("edited_by").references(() => user.id, { onDelete: "set null" }),
    /** Who and which agents edited since the last version. */
    pendingAuthors: text("pending_authors").array().notNull().default([]),
    versionedAt: time("versioned_at"),
    trashedAt: time("trashed_at"),
  },
  (t) => [index("project_owner_idx").on(t.ownerId), index("project_edited_idx").on(t.editedAt)],
);

export const projectMember = pgTable(
  "project_member",
  {
    projectId: projectRef(),
    userId: userRef("user_id"),
    role: text("role", { enum: ["editor", "viewer"] }).notNull(),
    createdAt: time("created_at").defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.userId] }),
    index("project_member_user_idx").on(t.userId),
  ],
);

/** Anyone in the group who opens the link joins with its role. */
export const shareLink = pgTable(
  "share_link",
  {
    projectId: projectRef(),
    role: text("role", { enum: ["editor", "viewer"] }).notNull(),
    token: text("token").notNull().unique(),
    createdAt: time("created_at").defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.role] })],
);

/** Folders belong to one user, so everyone can sort shared projects their own way. */
export const folder = pgTable(
  "folder",
  {
    id: id(),
    userId: userRef("user_id"),
    parentId: uuid("parent_id").references((): AnyPgColumn => folder.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdAt: time("created_at").defaultNow().notNull(),
  },
  (t) => [index("folder_user_idx").on(t.userId)],
);

export const placement = pgTable(
  "placement",
  {
    userId: userRef("user_id"),
    projectId: projectRef(),
    folderId: uuid("folder_id")
      .notNull()
      .references(() => folder.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.userId, t.projectId] })],
);

/** File contents by hash: uploads, and the texts of saved versions. */
export const blob = pgTable(
  "blob",
  {
    projectId: projectRef(),
    hash: text("hash").notNull(),
    size: integer("size").notNull(),
    data: bytea("data").notNull(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.hash] })],
);

export const version = pgTable(
  "version",
  {
    id: id(),
    projectId: projectRef(),
    kind: text("kind", { enum: ["auto", "named", "restore", "agent"] }).notNull(),
    name: text("name"),
    manifest: jsonb("manifest").$type<Manifest>().notNull(),
    /** Hash of the manifest, to skip versions that change nothing. */
    checksum: text("checksum").notNull(),
    authors: text("authors").array().notNull().default([]),
    createdAt: time("created_at").defaultNow().notNull(),
  },
  (t) => [index("version_project_idx").on(t.projectId, t.createdAt)],
);
