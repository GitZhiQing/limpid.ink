import { randomUUID } from "node:crypto";
import { and, count, desc, eq, isNull, or } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { commentInput, moderationInput, visibilityInput, type CommentFilter, type CommentPage, type ModerationPage, type ReaderComment } from "@/lib/comments";
import { getDatabase, type DatabaseContext } from "./db";
import { adminOwner, articleRevisions, articles, auditLog, comments } from "./db/schema";
import { AppError, conflict, missing } from "./errors";
import { renderComment } from "./comment-markdown";
import { readSettings } from "./settings";

const parent = alias(comments, "parent");
const parentOfComment = and(eq(parent.id, comments.parentId), eq(parent.articleId, comments.articleId));
const replyFields = { name: parent.name, markdown: parent.markdown };
function replyTo(row: { name: string; markdown: string } | null) {
  if (!row) return null;
  const text = row.markdown.replace(/\s+/g, " ");
  return { name: row.name, excerpt: text.length > 64 ? `${text.slice(0, 64)}…` : text };
}
const pageSize = 20;
function pagination(total: number, requested: number) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return { total, pages, page: Math.min(requested, pages) };
}

export function commentService(context: DatabaseContext = getDatabase()) {
  const { db } = context;
  function openArticle(slug: string) {
    const row = db.select({ id: articles.id, enabled: articles.commentsEnabled }).from(articles)
      .innerJoin(articleRevisions, and(eq(articles.publishedRevisionId, articleRevisions.id), eq(articles.id, articleRevisions.articleId)))
      .where(and(eq(articles.slug, slug), isNull(articles.deletedAt))).get();
    if (!row) throw missing("文章不存在或尚未公开。");
    if (!row.enabled || !readSettings(context).values.commentsEnabled) throw new AppError(403, "COMMENTS_CLOSED", "评论已关闭。");
    return row.id;
  }

  function list(slug: string, authorHash: string | null, requested = 1): CommentPage<ReaderComment> {
    const articleId = openArticle(slug);
    const visible = and(eq(comments.articleId, articleId), eq(comments.hidden, false),
      or(eq(comments.visibility, "public"), authorHash ? eq(comments.authorHash, authorHash) : undefined));
    const info = pagination(db.select({ total: count() }).from(comments).where(visible).get()!.total, requested);
    // Resolve the quote at read time. Neither a name, an id nor a snippet survives a private/hidden parent.
    const rows = db.select({ comment: comments, reply: replyFields }).from(comments)
      .leftJoin(parent, and(parentOfComment, eq(parent.hidden, false), eq(parent.visibility, "public")))
      .where(visible).orderBy(desc(comments.pinned), desc(comments.createdAt), desc(comments.id))
      .limit(pageSize).offset((info.page - 1) * pageSize).all();
    return { ...info, items: rows.map(({ comment, reply }) => ({
      id: comment.id, name: comment.name, website: comment.website ?? null, createdAt: comment.createdAt.toISOString(), pinned: comment.pinned,
      visibility: comment.visibility, mine: comment.authorHash === authorHash,
      html: renderComment(comment.markdown), replyTo: replyTo(reply)
    })) };
  }

  function create(slug: string, input: unknown, authorHash: string) {
    const data = commentInput.parse(input);
    renderComment(data.markdown);
    return db.transaction(tx => {
      const articleId = openArticle(slug);
      if (data.parentId && !tx.select({ id: comments.id }).from(comments).where(and(
        eq(comments.id, data.parentId), eq(comments.articleId, articleId), eq(comments.visibility, "public"), eq(comments.hidden, false)
      )).get()) throw missing("要回复的评论已不可用，请取消回复后再试。");
      const id = randomUUID();
      tx.insert(comments).values({ ...data, id, articleId, authorHash, createdAt: new Date() }).run();
      return { id };
    }, { behavior: "immediate" });
  }

  function setVisibility(slug: string, input: unknown, authorHash: string | null) {
    const { id, visibility } = visibilityInput.parse(input);
    return db.transaction(tx => {
      const articleId = openArticle(slug);
      if (!authorHash || !tx.update(comments).set({ visibility, ...(visibility === "private" && { pinned: false }) })
        .where(and(eq(comments.id, id), eq(comments.articleId, articleId), eq(comments.authorHash, authorHash), eq(comments.hidden, false))).run().changes) {
        throw missing("评论不可用，或当前浏览器无法确认评论归属。");
      }
      return { id, visibility };
    }, { behavior: "immediate" });
  }

  function assertOwner(actorId: string) {
    if (!db.select().from(adminOwner).where(eq(adminOwner.userId, actorId)).get()) throw new AppError(403, "FORBIDDEN", "没有评论管理权限。");
  }
  function log(actorId: string, action: string, resourceId: string) {
    db.insert(auditLog).values({ id: randomUUID(), actorId, action, resourceId, createdAt: new Date() }).run();
  }
  function setArticleEnabled(id: string, enabled: boolean, actorId: string) {
    return db.transaction(tx => {
      assertOwner(actorId);
      const row = tx.select({ enabled: articles.commentsEnabled }).from(articles).where(and(eq(articles.id, id), isNull(articles.deletedAt))).get();
      if (!row) throw missing("文章不存在或已移到回收站。");
      if (row.enabled !== enabled) {
        tx.update(articles).set({ commentsEnabled: enabled }).where(eq(articles.id, id)).run();
        log(actorId, enabled ? "article.comments-on" : "article.comments-off", id);
      }
      return { enabled, siteEnabled: readSettings(context).values.commentsEnabled };
    }, { behavior: "immediate" });
  }

  function manage(actorId: string, filter: CommentFilter = "all", requested = 1): ModerationPage {
    assertOwner(actorId);
    const filters = {
      all: undefined, hidden: eq(comments.hidden, true), pinned: eq(comments.pinned, true),
      public: and(eq(comments.hidden, false), eq(comments.visibility, "public")),
      private: and(eq(comments.hidden, false), eq(comments.visibility, "private"))
    };
    const counts = { all: 0, private: 0, public: 0, hidden: 0, pinned: 0 };
    for (const row of db.select({ hidden: comments.hidden, pinned: comments.pinned, visibility: comments.visibility, n: count() })
      .from(comments).groupBy(comments.hidden, comments.pinned, comments.visibility).all()) {
      counts.all += row.n;
      counts[row.hidden ? "hidden" : row.visibility] += row.n;
      if (row.pinned) counts.pinned += row.n;
    }
    const info = pagination(counts[filter], requested);
    const rows = db.select({ comment: comments, title: articleRevisions.title, reply: replyFields }).from(comments)
      .innerJoin(articles, eq(articles.id, comments.articleId)).leftJoin(articleRevisions, eq(articles.draftRevisionId, articleRevisions.id))
      .leftJoin(parent, parentOfComment).where(filters[filter]).orderBy(desc(comments.createdAt), desc(comments.id))
      .limit(pageSize).offset((info.page - 1) * pageSize).all();
    return { ...info, counts, enabled: readSettings(context).values.commentsEnabled,
      items: rows.map(({ comment: { authorHash: _, parentId: __, createdAt, ...comment }, title, reply }) => ({
        ...comment, createdAt: createdAt.toISOString(), title: title || "未命名文章", replyTo: replyTo(reply)
      })) };
  }

  function moderate(input: unknown, actorId: string) {
    const { id, action } = moderationInput.parse(input);
    return db.transaction(tx => {
      assertOwner(actorId);
      const where = eq(comments.id, id);
      const row = tx.select().from(comments).where(where).get();
      if (!row) throw missing("评论不存在或已删除。");
      if (action === "pin" && (row.hidden || row.visibility !== "public")) throw conflict("只能置顶未隐藏的公开评论。");
      if (action === "delete") tx.delete(comments).where(where).run();
      else {
        const changes = { hide: { hidden: true, pinned: false }, show: { hidden: false }, pin: { pinned: true }, unpin: { pinned: false } };
        tx.update(comments).set(changes[action]).where(where).run();
      }
      log(actorId, `comment.${action}`, id);
      return { id, action };
    }, { behavior: "immediate" });
  }
  return { list, create, setVisibility, setArticleEnabled, manage, moderate };
}
