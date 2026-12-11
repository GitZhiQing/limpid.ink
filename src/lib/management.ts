import { z } from "zod";
import { mediaUsesSchema, type MediaUse } from "./media";

export const settingsSchema = z.object({
  title: z.string().trim().min(1, "请填写站名。").max(40),
  subtitle: z.string().trim().max(60),
  description: z.string().trim().max(200),
  aboutMarkdown: z.string().max(64 * 1024),
  homePinnedCount: z.number().int().min(0).max(10),
  homeRecentCount: z.number().int().min(1).max(30)
}).strict();
export type SettingsValues = z.infer<typeof settingsSchema>;
export type SettingsData = { values: SettingsValues; version: number; updatedAt: string | null };

export const defaultSettings: SettingsValues = {
  title: "Limpid.Ink", subtitle: "至清的博客",
  description: "Limpid.Ink，至清的博客。长一点的文字放进文章，短一点的想法留在小记。",
  aboutMarkdown: "这里是 Limpid.Ink，至清的博客。\n\n长一点的文字放进文章，短一点的想法留在小记。首页只列出值得先读的几篇，其他内容在归档里慢慢找。",
  homePinnedCount: 1, homeRecentCount: 5
};

export const momentTextSchema = z.string().max(5000, "小记最多 5000 个字符。");
export const createMomentSchema = z.object({ id: z.uuid(), text: momentTextSchema, images: mediaUsesSchema.default([]) }).strict();
export const saveMomentSchema = z.object({ expectedVersion: z.number().int().positive(), text: momentTextSchema, images: mediaUsesSchema.optional() }).strict();
export type MomentData = { id: string; text: string; images: MediaUse[]; publicText: string | null; publishedAt: string | null; savedAt: string; version: number; status: "draft" | "published" | "changed" | "withdrawn" };
export type PublicMoment = { id: string; text: string; publishedAt: string; images: (MediaUse & { width: number; height: number; widths: number[] })[] };
export type MomentPage = { items: PublicMoment[]; nextCursor: string | null; hasMore: boolean };
export type ManagedTaxonomyItem = { id: string; name: string; slug: string; version: number; references: number; publishedReferences: number };
export type ManagedTaxonomy = { categories: ManagedTaxonomyItem[]; tags: ManagedTaxonomyItem[] };
export type TaxonomyUsage = { id: string; title: string; scope: "公开版" | "草稿" | "仅历史版本" | "回收站"; revisions: number; savedAt: string };
