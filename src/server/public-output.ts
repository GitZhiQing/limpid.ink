import { and, desc, eq, isNotNull } from "drizzle-orm";
import { getDatabase, type DatabaseContext } from "./db";
import { articles, articleRevisions, moments } from "./db/schema";
import { readSettings } from "./settings";
import { readConfig, type AppConfig } from "./config";
import { renderMarkdown } from "./markdown";
import { readMomentMedia } from "./media";
import { AppError } from "./errors";

export const xml = (value: string) => value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "").replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[character]!);
export function publicPostRows(context = getDatabase()) {
  return context.db.select({ slug: articles.slug, title: articleRevisions.title, markdown: articleRevisions.markdown, publishedAt: articles.firstPublishedAt, updatedAt: articles.publicUpdatedAt }).from(articles).innerJoin(articleRevisions, and(eq(articles.publishedRevisionId, articleRevisions.id), eq(articles.id, articleRevisions.articleId))).orderBy(desc(articles.publicUpdatedAt), articles.id).all();
}
export function publicSitemap(context = getDatabase(), config = readConfig()) {
  const posts = publicPostRows(context);
  const notes = context.db.select({ id: moments.id, publishedAt: moments.publishedAt }).from(moments).where(and(isNotNull(moments.publicText), isNotNull(moments.publishedAt))).all();
  if (posts.length + notes.length > 49996) throw new AppError(413, "SITEMAP_LIMIT", "文章数量超出单站点地图限制，需启用分片；未静默截断。");
  return [...["/", "/archive", "/moments", "/about"].map(route => ({ url: new URL(route, config.origin).href })), ...posts.map(post => ({ url: new URL(`/posts/${post.slug}`, config.origin).href, lastModified: post.updatedAt! })), ...notes.map(note => ({ url: new URL(`/moments/${note.id}`, config.origin).href }))];
}
function absoluteHtml(html: string, origin: string) {
  return html.replace(/\b(src|href|data-full-src)="\/(?!\/)/g, `$1="${origin}/`).replace(/srcset="([^"]+)"/g, (_, set: string) => `srcset="${set.split(",").map(part => part.trim().startsWith("/") ? `${origin}${part.trim()}` : part.trim()).join(", ")}"`);
}
export async function rssFeed(context: DatabaseContext = getDatabase(), config: AppConfig = readConfig()) {
  const { values } = readSettings(context);
  // Both pointers are read synchronously before rendering. No current private draft can
  // enter RSS, and request-time output avoids stale entries after withdrawal.
  const posts = publicPostRows(context).slice(0, 50);
  const notes = context.db.select().from(moments).where(and(isNotNull(moments.publicText), isNotNull(moments.publishedAt))).orderBy(desc(moments.publishedAt), moments.id).limit(50).all();
  const source = [...posts.map(post => ({ kind: "post" as const, item: post, time: post.updatedAt!.getTime() })), ...notes.map(note => ({ kind: "moment" as const, item: note, images: readMomentMedia(context, note.id, "public"), time: note.publishedAt!.getTime() }))].sort((a, b) => b.time - a.time).slice(0, 50);
  const items: string[] = [];
  for (const entry of source) {
    const url = new URL(entry.kind === "post" ? `/posts/${entry.item.slug}` : `/moments/${entry.item.id}`, config.origin).href;
    const title = entry.kind === "post" ? entry.item.title : `小记 · ${entry.item.publicText!.slice(0, 40)}`;
    const html = entry.kind === "post" ? absoluteHtml((await renderMarkdown(entry.item.markdown, context, { wait: true })).html, config.origin) : `<p>${xml(entry.item.publicText!).replaceAll("\n", "<br />")}</p>${entry.images.map(image => `<figure><img src="${config.origin}/media/${image.mediaId}" alt="${xml(image.alt)}" />${image.caption ? `<figcaption>${xml(image.caption)}</figcaption>` : ""}</figure>`).join("")}`;
    items.push(`<item><title>${xml(title)}</title><link>${xml(url)}</link><guid isPermaLink="true">${xml(url)}</guid><pubDate>${new Date(entry.time).toUTCString()}</pubDate><description>${xml(html)}</description></item>`);
  }
  const built = source.length ? `<lastBuildDate>${new Date(source[0].time).toUTCString()}</lastBuildDate>` : "";
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>${xml(values.title)}</title><link>${xml(config.origin)}</link><description>${xml(values.description)}</description><language>zh-CN</language><atom:link href="${xml(config.origin)}/rss.xml" rel="self" type="application/rss+xml"/>${built}${items.join("")}</channel></rss>`;
}
