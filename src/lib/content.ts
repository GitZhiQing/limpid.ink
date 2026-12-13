import { z } from "zod";

export const slugSchema = z.string().trim().min(1, "请填写文章地址。").max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "地址只能包含小写字母、数字和单个连字符。");
export const draftSchema = z.object({
  title: z.string().trim().max(200, "标题最多 200 个字符。"),
  slug: slugSchema,
  markdown: z.string().max(256 * 1024, "正文超出允许大小。"),
  categoryId: z.uuid().nullable().default(null),
  tagIds: z.array(z.uuid()).max(20, "最多选择 20 个标签。").transform(ids => [...new Set(ids)].sort()).default([]),
  pinned: z.boolean().default(false),
  publishedAt: z.iso.datetime({ offset: true }).nullable().default(null)
}).strict();
/** Saving a draft. `slugMode` says how its address is kept: "auto" follows the title until the
 *  article is first published (the draft's slug is then ignored and may be empty), "manual" keeps the
 *  typed one. Left out, the article keeps the mode it has. */
export const saveDraftSchema = z.object({
  expectedVersion: z.number().int().min(1),
  draft: draftSchema.extend({ slug: z.string().trim().max(100) }),
  slugMode: z.enum(["auto", "manual"]).optional()
}).strict();
export type SlugMode = "auto" | "manual";
export const publishSchema = z.object({ expectedVersion: z.number().int().min(1), revisionId: z.uuid() }).strict();
export const versionSchema = z.object({ expectedVersion: z.number().int().min(1) }).strict();

export type DraftInput = z.infer<typeof draftSchema>;
export type TaxonomyItem = { id: string; name: string; slug: string };
export type Taxonomy = { categories: TaxonomyItem[]; tags: TaxonomyItem[] };
export type RevisionData = DraftInput & { id: string; number: number; createdAt: string; hash: string };
export type ArticleData = {
  id: string;
  version: number;
  slug: string;
  draft: RevisionData;
  publishedRevisionId: string | null;
  firstPublishedAt: string | null;
  publicUpdatedAt: string | null;
  status: "draft" | "published" | "changed" | "withdrawn";
  /** Set while the article is in the recycle bin. */
  deletedAt: string | null;
  /** Whether the draft's address follows its title ("auto") or was typed ("manual"). Once published
   *  the address never follows the title again, whatever this says. */
  slugMode: SlugMode;
};
/** One row of the admin article list. Category, tags, pin and length describe the current draft, so a
 *  wide list and the detail pane can show them without loading the article. `characters` counts the draft's
 *  plain text, whitespace excluded. */
export type ArticleListItem = Omit<ArticleData, "draft"> & {
  title: string; draftSlug: string; savedAt: string; excerpt: string;
  draftNumber: number; category: TaxonomyItem | null; tags: TaxonomyItem[]; pinned: boolean; characters: number;
};
export type PublicPost = {
  slug: string;
  title: string;
  markdown: string;
  publishedAt: string;
  updatedAt: string;
  pinned: boolean;
  category: TaxonomyItem | null;
  tags: TaxonomyItem[];
};
/** A public article as the home page settings preview needs it. */
export type HomeCandidate = { id: string; title: string; pinned: boolean; updatedAt: string };
/** The home page rule (articleService().homePosts): the newest pinned articles up to the pinned count,
 *  then the newest of the rest up to the recent count. `candidates` must be newest first. */
export function homeSelection(candidates: HomeCandidate[], pinnedCount: number, recentCount: number) {
  const allPinned = candidates.filter(item => item.pinned);
  const pinned = allPinned.slice(0, Math.max(0, pinnedCount));
  const recent = candidates.filter(item => !pinned.includes(item)).slice(0, Math.max(0, recentCount));
  return { pinned, recent, allPinned };
}
export type RevisionSummary = { id: string; number: number; title: string; slug: string; createdAt: string; published: boolean };

export function draftSignature(draft: DraftInput) {
  return JSON.stringify({
    title: draft.title.trim(), slug: draft.slug.trim(), markdown: draft.markdown,
    categoryId: draft.categoryId ?? null, tagIds: [...new Set(draft.tagIds)].sort(),
    pinned: draft.pinned, publishedAt: draft.publishedAt ?? null
  });
}

export function draftValues(draft: RevisionData): DraftInput {
  return { title: draft.title, slug: draft.slug, markdown: draft.markdown, categoryId: draft.categoryId, tagIds: [...draft.tagIds], pinned: draft.pinned, publishedAt: draft.publishedAt };
}
