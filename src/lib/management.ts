import { z } from "zod";
import { mediaUsesSchema, type MediaUse } from "./media";

export const aboutMarkdownSchema = z.string().max(64 * 1024, "关于页正文不能超过 65536 个字符。");
export type AboutData = { version: number; markdown: string; changed: boolean };

export const settingsSchema = z.object({
  title: z.string().trim().min(1, "请填写站名。").max(40),
  subtitle: z.string().trim().max(60),
  description: z.string().trim().max(200),
  aboutMarkdown: aboutMarkdownSchema,
  lineBreaks: z.enum(["strict", "preserve"]),
  pageViews: z.boolean(),
  commentsEnabled: z.boolean(),
  // The home page: every pinned article (in homePinnedOrder; "custom" follows homePinnedIds), then
  // homeRecentCount of the rest, newest first by homeOrder.
  homeOrder: z.enum(["updated", "published"]),
  homeRecentCount: z.number().int().min(1).max(30),
  homePinnedOrder: z.enum(["updated", "published", "custom"]),
  homePinnedIds: z.array(z.uuid()).max(500)
}).strict();
export type SettingsValues = z.infer<typeof settingsSchema>;
export type LineBreaks = SettingsValues["lineBreaks"];
export type SettingsData = { values: SettingsValues; version: number; updatedAt: string | null };

export const defaultSettings: SettingsValues = {
  title: "Limpid.Ink", subtitle: "至清的博客",
  description: "Limpid.Ink，至清的博客。问渠那得清如许？为有源头活水来。",
  aboutMarkdown: "这里是 Limpid.Ink，至清的博客。\n\n> 问渠那得清如许？为有源头活水来。\n> ——朱熹《观书有感》\n\n首页只列出值得先读的几篇，其他内容在归档里慢慢找。",
  lineBreaks: "preserve", pageViews: false, commentsEnabled: false, homeOrder: "updated", homeRecentCount: 5, homePinnedOrder: "updated", homePinnedIds: []
};

/* Moments: one text and up to nine images, public or only for the owner. Writing one posts it;
   editing changes it in place. There are no drafts: what has not been posted stays in the browser. */
export const MOMENT_TEXT_LIMIT = 5000;
export const MOMENT_IMAGE_LIMIT = 9;
const momentTextSchema = z.string().max(MOMENT_TEXT_LIMIT, "小记最多 5000 个字符。");
export const momentVisibilitySchema = z.enum(["public", "private"]);
export type MomentVisibility = z.infer<typeof momentVisibilitySchema>;
const postedAtSchema = z.iso.datetime({ offset: true });
export const createMomentSchema = z.object({ id: z.uuid(), text: momentTextSchema, images: mediaUsesSchema.default([]), visibility: momentVisibilitySchema.default("public") }).strict();
/** A change to a moment: any of its text, images, visibility and time, against the version it was read at. */
export const updateMomentSchema = z.object({
  expectedVersion: z.number().int().positive(),
  text: momentTextSchema.optional(), images: mediaUsesSchema.optional(),
  visibility: momentVisibilitySchema.optional(), postedAt: postedAtSchema.optional()
}).strict();
export type MomentUpdate = z.infer<typeof updateMomentSchema>;
/** An image as a moment shows it: the use (description, caption) and the picture's size. */
export type MomentImage = MediaUse & { width: number; height: number; widths: number[] };
export type MomentData = { id: string; text: string; images: MomentImage[]; visibility: MomentVisibility; postedAt: string; updatedAt: string; version: number; deletedAt: string | null };
export type PublicMoment = { id: string; text: string; publishedAt: string; images: MomentImage[] };
/** The admin timeline, newest first, a page at a time. */
export type AdminMomentPage = { items: MomentData[]; nextCursor: string | null };
/** The admin timeline's filter: everything, only what is private, or only what has pictures. */
export const momentFilterSchema = z.enum(["all", "private", "images"]);
export type MomentFilter = z.infer<typeof momentFilterSchema>;
/** Counts for the moments page: all of them (public, private, this month) and how many a filter matches. */
export type MomentSummary = { total: number; public: number; private: number; month: number; matched: number };
export type MomentPage = { items: PublicMoment[]; nextCursor: string | null; hasMore: boolean };
export type ManagedTaxonomyItem = { id: string; name: string; slug: string; version: number; references: number; publishedReferences: number };
export type ManagedTaxonomy = { categories: ManagedTaxonomyItem[]; tags: ManagedTaxonomyItem[] };
export type TaxonomyUsage = { id: string; title: string; scope: "公开版" | "草稿" | "仅历史版本" | "回收站"; revisions: number; savedAt: string };
