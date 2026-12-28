import {
  AgentQueryError, agentSkillMarkdown, parseAgentQuery,
  type AgentMoment, type AgentPost, type AgentPostSummary, type AgentQuery, type AgentResult, type AgentTaxonomy
} from "@/lib/agent";
import { getDatabase, type DatabaseContext } from "./db";
import { AppError, missing } from "./errors";
import { readSettings } from "./settings";
import { articleService } from "./articles";
import { momentService } from "./moments";
import { agentKeyService } from "./agent-keys";

const taxonomy = ({ name, slug }: { name: string; slug: string }): AgentTaxonomy => ({ name, slug });
const postUrl = (origin: string, slug: string) => new URL(`/posts/${slug}`, origin).href;

function postSummary(origin: string, post: Omit<AgentPost, "markdown" | "url">): AgentPostSummary {
  return {
    slug: post.slug, title: post.title, url: postUrl(origin, post.slug),
    publishedAt: post.publishedAt, updatedAt: post.updatedAt,
    category: post.category ? taxonomy(post.category) : null,
    tags: post.tags.map(taxonomy)
  };
}

/* The Agent Skills read surface. It is off unless the author saved it on and every request must
   carry a current key. Only public fields are built here, one by one; nothing from the admin views
   (drafts, private notes, about drafts, comments, versions) can reach a response. Reading never
   writes: no view counts, no last-used timestamps. */
export function agentService(context: DatabaseContext = getDatabase()) {
  const articles = articleService(context);
  const moments = momentService(context);
  const keys = agentKeyService(context);

  function read(params: URLSearchParams, authorization: string | null, origin: string): AgentResult {
    const settings = readSettings(context).values;
    if (!settings.agentSkills) throw missing();
    if (!keys.accepts(authorization)) {
      throw new AppError(401, "AGENT_KEY_REQUIRED", "需要有效的 Agent Skills 密钥。请向博客作者索取，并放在 Authorization: Bearer 请求头中。");
    }
    let query: AgentQuery;
    try { query = parseAgentQuery(params); }
    catch (error) {
      if (error instanceof AgentQueryError) throw new AppError(400, "INVALID_QUERY", error.message);
      throw error;
    }

    if (query.view === "skill") return { kind: "markdown", text: agentSkillMarkdown(origin) };
    if (query.view === "site") {
      const publicTaxonomy = articles.publicTaxonomy();
      return {
        kind: "json",
        data: {
          site: { url: origin, title: settings.title, description: settings.description },
          about: { url: new URL("/about", origin).href, markdown: settings.aboutMarkdown },
          categories: publicTaxonomy.categories.map(taxonomy),
          tags: publicTaxonomy.tags.map(taxonomy),
          months: publicTaxonomy.months
        }
      };
    }
    if (query.view === "posts") {
      const result = articles.searchPublicPosts({ q: query.q, category: query.category, tag: query.tag, month: query.month, page: query.page, limit: query.limit });
      return {
        kind: "json",
        data: { items: result.items.map(({ markdown: _, pinned: _pinned, ...post }) => postSummary(origin, post)), page: result.page, limit: query.limit, total: result.matched, pages: result.pages }
      };
    }
    if (query.view === "post") {
      let found = articles.getPublicPost(query.slug);
      if (found.redirect) found = articles.getPublicPost(found.redirect);
      const post = found.post;
      if (!post) throw missing("文章不存在或尚未公开。");
      return { kind: "json", data: { ...postSummary(origin, post), markdown: post.markdown } };
    }

    const page = moments.listPublic(query.cursor, query.limit);
    const items: AgentMoment[] = page.items.map(item => ({
      id: item.id, url: new URL(`/moments/${item.id}`, origin).href, text: item.text, publishedAt: item.publishedAt,
      images: item.images.map(image => ({
        url: new URL(`/media/${image.mediaId}`, origin).href, alt: image.alt, caption: image.caption, source: image.source
      }))
    }));
    return { kind: "json", data: { items, hasMore: page.hasMore, nextCursor: page.nextCursor } };
  }

  return { read };
}
