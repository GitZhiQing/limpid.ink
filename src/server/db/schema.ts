import { sql } from "drizzle-orm";
import { check, index, integer, primaryKey, sqliteTable, text, uniqueIndex, type AnySQLiteColumn } from "drizzle-orm/sqlite-core";

const createdAt = () => integer("created_at", { mode: "timestamp_ms" }).notNull();
const updatedAt = () => integer("updated_at", { mode: "timestamp_ms" }).notNull();

export const user = sqliteTable("users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" }).notNull().default(false),
  image: text("image"),
  createdAt: createdAt(),
  updatedAt: updatedAt()
});

export const session = sqliteTable("sessions", {
  id: text("id").primaryKey(),
  token: text("token").notNull().unique(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  createdAt: createdAt(),
  updatedAt: updatedAt()
}, table => [index("sessions_user_idx").on(table.userId)]);

export const account = sqliteTable("accounts", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: integer("access_token_expires_at", { mode: "timestamp_ms" }),
  refreshTokenExpiresAt: integer("refresh_token_expires_at", { mode: "timestamp_ms" }),
  scope: text("scope"),
  password: text("password"),
  createdAt: createdAt(),
  updatedAt: updatedAt()
}, table => [index("accounts_user_idx").on(table.userId)]);

export const verification = sqliteTable("verifications", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt()
}, table => [index("verifications_identifier_idx").on(table.identifier)]);

export const adminOwner = sqliteTable("admin_owner", {
  singleton: integer("singleton").primaryKey().default(1),
  userId: text("user_id").notNull().unique().references(() => user.id, { onDelete: "restrict" }),
  developmentOnly: integer("development_only", { mode: "boolean" }).notNull().default(false)
}, table => [check("single_admin_only", sql`${table.singleton} = 1`)]);

export const rateLimits = sqliteTable("rate_limits", {
  key: text("key").primaryKey(),
  windowStart: integer("window_start").notNull(),
  count: integer("count").notNull()
});

// Only a digest and a masked hint are kept: a created Agent Skills key is shown once and cannot be
// recovered. Requests look the digest up and never update this table.
export const agentKeys = sqliteTable("agent_keys", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  hint: text("hint").notNull(),
  hash: text("hash").notNull().unique(),
  createdAt: createdAt()
});

export const auditLog = sqliteTable("audit_log", {
  id: text("id").primaryKey(),
  actorId: text("actor_id").notNull().references(() => user.id, { onDelete: "restrict" }),
  action: text("action").notNull(),
  resourceId: text("resource_id").notNull(),
  details: text("details").notNull().default("{}"),
  createdAt: createdAt()
}, table => [index("audit_created_idx").on(table.createdAt)]);

/** One reversible action, for the few seconds its "撤销" is offered. `before` and `after` hold the same
 *  fields: undoing writes `before` back only while the resource still holds `after`, so a later change
 *  to those fields is never overwritten, while unrelated edits (an autosaved draft) do not block it. */
export const undoActions = sqliteTable("undo_actions", {
  id: text("id").primaryKey(),
  actorId: text("actor_id").notNull().references(() => user.id, { onDelete: "restrict" }),
  kind: text("kind").notNull(),
  resourceId: text("resource_id").notNull(),
  before: text("before").notNull(),
  after: text("after").notNull(),
  createdAt: createdAt(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  usedAt: integer("used_at", { mode: "timestamp_ms" })
}, table => [index("undo_actions_expires_idx").on(table.expiresAt)]);

export const contentImports = sqliteTable("content_imports", {
  id: text("id").primaryKey(), actorId: text("actor_id").notNull().references(() => user.id, { onDelete: "restrict" }),
  state: text("state", { enum: ["prepared", "processing", "completed", "failed"] }).notNull(),
  sourceHash: text("source_hash").notNull(), plan: text("plan").notNull(), result: text("result"), createdAt: createdAt()
});

export const integrityRuns = sqliteTable("integrity_runs", {
  id: text("id").primaryKey(), actorId: text("actor_id").notNull().references(() => user.id, { onDelete: "restrict" }),
  ok: integer("ok", { mode: "boolean" }).notNull(), code: text("code"), report: text("report").notNull(), createdAt: createdAt()
}, table => [index("integrity_runs_created_idx").on(table.createdAt)]);

// A merged category or tag stays in the table and points at the one it became (`mergedInto`, never
// a chain): revisions keep their references, every reader resolves them (src/server/taxonomy.ts),
// and old archive links redirect.
export const categories = sqliteTable("categories", {
  id: text("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  version: integer("version").notNull().default(1),
  // The owner's order: the editor's list, the sidebar and the public archive's category filter.
  position: integer("position").notNull().default(0),
  mergedInto: text("merged_into").references((): AnySQLiteColumn => categories.id, { onDelete: "restrict" })
}, table => [index("categories_position_idx").on(table.position)]);

export const tags = sqliteTable("tags", {
  id: text("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  version: integer("version").notNull().default(1),
  mergedInto: text("merged_into").references((): AnySQLiteColumn => tags.id, { onDelete: "restrict" })
});

export const articles = sqliteTable("articles", {
  id: text("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  draftSlug: text("draft_slug").notNull().unique(),
  draftRevisionId: text("draft_revision_id").references((): AnySQLiteColumn => articleRevisions.id, { onDelete: "restrict" }),
  publishedRevisionId: text("published_revision_id").references((): AnySQLiteColumn => articleRevisions.id, { onDelete: "restrict" }),
  version: integer("version").notNull().default(1),
  firstPublishedAt: integer("first_published_at", { mode: "timestamp_ms" }),
  publicUpdatedAt: integer("public_updated_at", { mode: "timestamp_ms" }),
  publicContentHash: text("public_content_hash"),
  pinned: integer("pinned", { mode: "boolean" }).notNull().default(false),
  commentsEnabled: integer("comments_enabled", { mode: "boolean" }).notNull().default(true),
  // Set on soft deletion. Revisions remain available until a separate, confirmed purge.
  deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
  // 'auto': the draft's address follows its title until it is first published; 'manual': typed by hand.
  slugMode: text("slug_mode", { enum: ["auto", "manual"] }).notNull().default("manual"),
  createdAt: createdAt()
}, table => [
  index("articles_published_time_idx").on(table.firstPublishedAt),
  index("articles_deleted_idx").on(table.deletedAt),
  index("articles_public_updated_idx").on(table.publicUpdatedAt),
  check("article_positive_version", sql`${table.version} >= 1`),
  check("article_publish_dates", sql`${table.publishedRevisionId} IS NULL OR (${table.firstPublishedAt} IS NOT NULL AND ${table.publicUpdatedAt} IS NOT NULL)`)
]);

export const comments = sqliteTable("comments", {
  id: text("id").primaryKey(),
  articleId: text("article_id").notNull().references(() => articles.id, { onDelete: "cascade" }),
  parentId: text("parent_id").references((): AnySQLiteColumn => comments.id, { onDelete: "set null" }),
  authorHash: text("author_hash").notNull(),
  name: text("name").notNull(),
  website: text("website"),
  markdown: text("markdown").notNull(),
  visibility: text("visibility", { enum: ["public", "private"] }).notNull().default("public"),
  hidden: integer("hidden", { mode: "boolean" }).notNull().default(false),
  pinned: integer("pinned", { mode: "boolean" }).notNull().default(false),
  createdAt: createdAt()
}, table => [
  index("comments_article_idx").on(table.articleId, table.hidden, table.pinned, table.createdAt, table.id),
  index("comments_parent_idx").on(table.parentId),
  index("comments_time_idx").on(table.createdAt, table.id),
  check("comment_visibility", sql`${table.visibility} IN ('public', 'private')`),
  check("comment_pin", sql`${table.pinned} = 0 OR (${table.visibility} = 'public' AND ${table.hidden} = 0)`)
]);

export const articleRevisions = sqliteTable("article_revisions", {
  id: text("id").primaryKey(),
  articleId: text("article_id").notNull().references(() => articles.id, { onDelete: "restrict" }),
  number: integer("number").notNull(),
  title: text("title").notNull(),
  slug: text("slug").notNull(),
  markdown: text("markdown").notNull(),
  searchText: text("search_text").notNull(),
  categoryId: text("category_id").references(() => categories.id, { onDelete: "restrict" }),
  pinned: integer("pinned", { mode: "boolean" }).notNull().default(false),
  publishedAt: integer("published_at", { mode: "timestamp_ms" }),
  hash: text("hash").notNull(),
  contentHash: text("content_hash").notNull(),
  createdBy: text("created_by").notNull().references(() => user.id, { onDelete: "restrict" }),
  createdAt: createdAt()
}, table => [
  uniqueIndex("revision_article_number_unique").on(table.articleId, table.number),
  index("revision_article_idx").on(table.articleId),
  check("revision_positive_number", sql`${table.number} >= 1`)
]);

export const revisionTags = sqliteTable("revision_tags", {
  revisionId: text("revision_id").notNull().references(() => articleRevisions.id, { onDelete: "cascade" }),
  tagId: text("tag_id").notNull().references(() => tags.id, { onDelete: "restrict" })
}, table => [primaryKey({ columns: [table.revisionId, table.tagId] }), index("revision_tag_lookup_idx").on(table.tagId, table.revisionId)]);

export const redirects = sqliteTable("redirects", {
  fromSlug: text("from_slug").primaryKey(),
  articleId: text("article_id").notNull().references(() => articles.id, { onDelete: "restrict" }),
  createdAt: createdAt()
});

/** A moment: one text, public or only for the owner, at a time on the timeline that can be changed
 *  (migration 0010; before it, a draft and a public snapshot). */
export const moments = sqliteTable("moments", {
  id: text("id").primaryKey(),
  text: text("text").notNull(),
  visibility: text("visibility", { enum: ["public", "private"] }).notNull().default("public"),
  postedAt: integer("posted_at", { mode: "timestamp_ms" }).notNull(),
  version: integer("version").notNull().default(1),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().default(sql`(unixepoch() * 1000)`),
  deletedAt: integer("deleted_at", { mode: "timestamp_ms" })
}, table => [
  index("moments_timeline_idx").on(table.postedAt, table.id), index("moments_deleted_idx").on(table.deletedAt),
  check("moments_visibility", sql`${table.visibility} IN ('public', 'private')`)
]);

export const media = sqliteTable("media", {
  id: text("id").primaryKey(),
  originalName: text("original_name").notNull(),
  originalPath: text("original_path").notNull(),
  mime: text("mime").notNull(),
  bytes: integer("bytes").notNull(),
  storedBytes: integer("stored_bytes").notNull(),
  width: integer("width").notNull(),
  height: integer("height").notNull(),
  hash: text("hash").notNull(),
  variants: text("variants").notNull().default("[]"),
  // A committed purge keeps its quota reservation until all owned files are gone.
  state: text("state", { enum: ["processing", "ready", "failed", "recycled", "purging"] }).notNull(),
  alt: text("alt").notNull().default(""),
  caption: text("caption").notNull().default(""),
  source: text("source").notNull().default(""),
  version: integer("version").notNull().default(1),
  createdBy: text("created_by").notNull().references(() => user.id, { onDelete: "restrict" }),
  createdAt: createdAt()
}, table => [index("media_created_idx").on(table.createdAt), check("media_positive_size", sql`${table.bytes} > 0 AND ${table.storedBytes} >= ${table.bytes}`)]);

export const mediaRepairs = sqliteTable("media_repairs", {
  id: text("id").primaryKey(), mediaId: text("media_id").notNull().references(() => media.id, { onDelete: "restrict" }),
  state: text("state", { enum: ["processing", "ready", "failed"] }).notNull(),
  variants: text("variants").notNull(), reservedBytes: integer("reserved_bytes").notNull(),
  errorCode: text("error_code"), actorId: text("actor_id").notNull().references(() => user.id, { onDelete: "restrict" }),
  createdAt: createdAt(), updatedAt: updatedAt()
}, table => [index("media_repairs_media_idx").on(table.mediaId)]);

export const revisionMedia = sqliteTable("revision_media", {
  revisionId: text("revision_id").notNull().references(() => articleRevisions.id, { onDelete: "restrict" }),
  mediaId: text("media_id").notNull().references(() => media.id, { onDelete: "restrict" })
}, table => [primaryKey({ columns: [table.revisionId, table.mediaId] }), index("revision_media_lookup").on(table.mediaId)]);

export const momentMedia = sqliteTable("moment_media", {
  momentId: text("moment_id").notNull().references(() => moments.id, { onDelete: "restrict" }),
  mediaId: text("media_id").notNull().references(() => media.id, { onDelete: "restrict" }),
  position: integer("position").notNull(),
  alt: text("alt").notNull(), caption: text("caption").notNull(), source: text("source").notNull()
}, table => [primaryKey({ columns: [table.momentId, table.position] }), index("moment_media_lookup").on(table.mediaId)]);

export const settingsMedia = sqliteTable("settings_media", {
  mediaId: text("media_id").primaryKey().references(() => media.id, { onDelete: "restrict" })
});

export const pageViewPeriods = sqliteTable("page_view_periods", {
  startDay: text("start_day").primaryKey(),
  endDay: text("end_day")
});

export const pageViewsDaily = sqliteTable("page_views_daily", {
  day: text("day").notNull(), pageType: text("page_type").notNull(), pageId: text("page_id").notNull(),
  visitor: text("visitor", { enum: ["reader", "owner"] }).notNull(),
  views: integer("views").notNull()
}, table => [
  primaryKey({ columns: [table.day, table.pageType, table.pageId, table.visitor] }),
  check("visitor_valid", sql`${table.visitor} IN ('reader', 'owner')`),
  check("page_type_valid", sql`${table.pageType} IN ('home', 'archive', 'about', 'moments', 'moment', 'article')`),
  check("views_positive", sql`${table.views} > 0`)
]);

export const siteSettings = sqliteTable("site_settings", {
  singleton: integer("singleton").primaryKey().default(1),
  value: text("value").notNull(),
  version: integer("version").notNull().default(1),
  updatedAt: updatedAt()
}, table => [check("single_settings_only", sql`${table.singleton} = 1`)]);

