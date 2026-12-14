import { z } from "zod";
import { formatImageDirective, formatImageLine, type ImageValues } from "./image-line";

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const DEFAULT_MEDIA_QUOTA_BYTES = 2 * 1024 * 1024 * 1024;
export const mediaIdSchema = z.uuid();
export const mediaDescriptionSchema = z.object({
  alt: z.string().max(300).default(""),
  caption: z.string().max(500).default(""),
  source: z.string().max(500).refine(value => {
    if (!value) return true;
    try { const url = new URL(value); return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password; } catch { return false; }
  }, "来源应为完整的 HTTP(S) 地址。").default("")
});
export const mediaUseSchema = mediaDescriptionSchema.extend({ mediaId: mediaIdSchema }).strict();
export const mediaUsesSchema = z.array(mediaUseSchema).max(9, "最多选择9张图片。").refine(items => new Set(items.map(item => item.mediaId)).size === items.length, "同一图组不要重复选择图片。");
export type MediaUse = z.infer<typeof mediaUseSchema>;
export type ImageLayout = ImageValues["layout"];
export type MediaVariant = { key: string; width: number; height: number; bytes: number; mime: string; path: string };
export type MediaInfo = {
  id: string; originalName: string; mime: string; bytes: number; storedBytes: number; width: number; height: number;
  state: "processing" | "ready" | "failed" | "recycled" | "purging"; version: number; alt: string; caption: string; source: string; createdAt: string;
  references: number; publishedReferences: number;
};
export type MediaView = "all" | "unused" | "recycled";
export type MediaList = { items: MediaInfo[]; total: number; page: number; pages: number; usedBytes: number; quotaBytes: number; counts: Record<MediaView, number> };
export type MediaReference = { kind: "article" | "moment" | "about"; id: string; title: string; scope: string; revision?: number };
export const mediaUrl = (id: string, variant?: string) => `/media/${id}${variant ? `?variant=${encodeURIComponent(variant)}` : ""}`;
export const bytesLabel = (bytes: number) => bytes >= 1024 * 1024 * 1024 ? `${(bytes / 1024 ** 3).toFixed(1)} GiB` : bytes >= 1024 * 1024 ? `${(bytes / 1024 ** 2).toFixed(1)} MiB` : `${Math.ceil(bytes / 1024)} KiB`;

// A media record's pixel dimensions must never become a per-occurrence percentage.
function imageValues({ mediaId, alt, caption, source }: MediaUse, layout: ImageLayout): ImageValues {
  return { src: mediaUrl(mediaId), alt, caption, source, layout };
}
export function imageDirective(use: MediaUse, layout: ImageLayout = "normal") {
  return formatImageDirective(imageValues(use, layout));
}
/** Column count for a batch dropped or pasted together: three for 3, 5, 6… images, otherwise two. */
export const galleryColumns = (count: number): 2 | 3 => count === 3 || count >= 5 ? 3 : 2;
/** Blank lines that make `snippet` its own block at a position, given up to two characters on each
 *  side ("" at the start or end of the document). Never stacks extra blank lines. */
export function asBlock(snippet: string, before: string, after: string) {
  const lead = !before || before.endsWith("\n\n") || before === "\n" ? "" : before.endsWith("\n") ? "\n" : "\n\n";
  const trail = after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n";
  return lead + snippet + trail;
}
export function imagesMarkdown(items: MediaUse[], layout: ImageLayout | "gallery" = "normal", columns: 2 | 3 = 2) {
  if (layout === "gallery" || items.length > 1) return `:::gallery{columns="${columns}"}\n${items.map(item => imageDirective(item)).join("\n\n")}\n:::`;
  const item = items[0]; if (!item) return "";
  return formatImageLine(imageValues(item, layout));
}
