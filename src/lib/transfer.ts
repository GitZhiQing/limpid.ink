import { z } from "zod";
import { slugSchema } from "./content";
export const frontmatterSchema = z.object({ title: z.string().trim().max(200).default(""), slug: slugSchema.optional(), category: slugSchema.nullable().default(null), tags: z.array(slugSchema).max(20).default([]), pinned: z.boolean().default(false), publishedAt: z.iso.datetime({ offset: true }).nullable().default(null) }).strict();
export type ImportSummary = { id: string; digest: string; articles: { title: string; slug: string; renamed: boolean }[]; media: number; taxonomy: number; warnings: string[] };
export type ImportResult = { id: string; articleIds: string[]; mediaIds: string[]; published: false; repeated: boolean };
