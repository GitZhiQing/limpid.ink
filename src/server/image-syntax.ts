import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkDirective from "remark-directive";
import { visit } from "unist-util-visit";
import { z } from "zod";
import type { Root, RootContent } from "mdast";
import { AppError } from "./errors";
import { mediaIdSchema } from "@/lib/media";

export const markdownParser = unified().use(remarkParse).use(remarkGfm).use(remarkMath).use(remarkDirective);
export type ImageDirectiveAttributes = { src: string; layout: "normal" | "portrait" | "screenshot" | "wide"; alt: string; caption: string; source: string };
const attributes = z.object({ src: z.string().min(1), layout: z.enum(["normal", "portrait", "screenshot", "wide"]).default("normal"), alt: z.string().max(300).default(""), caption: z.string().max(500).default(""), source: z.string().max(500).default("") }).strict();
export function localMediaId(src: string) {
  if (!src.startsWith("/media/")) return null;
  const value = mediaIdSchema.safeParse(src.slice(7));
  if (!value.success) throw new AppError(400, "INVALID_MEDIA_URL", "本机图片地址须为 /media/加图片ID，不含查询参数或其他路径。");
  return value.data;
}
export function validateImageSource(src: string, strict = false) {
  const id = localMediaId(src);
  if (id) return id;
  if (/^https?:\/\//i.test(src)) { try { const url = new URL(src); if (url.username || url.password) throw new Error(); return null; } catch { /* invalid */ } }
  if (strict) throw new AppError(400, "INVALID_IMAGE_SOURCE", "图片须来自媒体库或完整 HTTP(S) 地址。");
  return null;
}
export function directiveAttributes(node: RootContent): ImageDirectiveAttributes {
  try {
    if (node.type !== "leafDirective" || node.name !== "image" || node.children.length) throw new Error();
    const value = attributes.parse(node.attributes ?? {});
    validateImageSource(value.src, true);
    if (value.source && !/^https?:\/\//i.test(value.source)) throw new Error();
    if (value.source) validateImageSource(value.source, true);
    return value;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(400, "INVALID_IMAGE_DIRECTIVE", "图片指令只支持 src、layout、alt、caption、source；不允许脚本、样式或其他属性。");
  }
}
export function validateImageSyntax(tree: Root) {
  const definitions = new Map<string, { url: string; title?: string | null }>();
  visit(tree, "definition", node => { if (!definitions.has(node.identifier.toLowerCase())) definitions.set(node.identifier.toLowerCase(), node); });
  visit(tree, "imageReference", (node, index, parent) => {
    const definition = definitions.get(node.identifier.toLowerCase());
    if (definition && parent && index !== undefined) {
      (parent.children as RootContent[])[index] = { type: "image", url: definition.url, title: definition.title, alt: node.alt, position: node.position };
    }
  });
  let images = 0;
  visit(tree, node => {
    if (node.type === "image") { images++; validateImageSource(node.url); }
    if (node.type === "leafDirective") { directiveAttributes(node); images++; }
    if (node.type === "textDirective") throw new AppError(400, "INVALID_IMAGE_DIRECTIVE", "不支持行内指令，请使用后台插入的图片块。");
    if (node.type === "containerDirective") {
      const keys = Object.keys(node.attributes ?? {});
      if (node.name !== "gallery" || keys.some(key => key !== "columns") || ![undefined, "2", "3"].includes(node.attributes?.columns ?? undefined) || node.children.length < 2 || node.children.length > 9 || node.children.some(child => child.type !== "leafDirective" || child.name !== "image")) {
        throw new AppError(400, "INVALID_GALLERY", "图组须包含2–9个图片指令，columns只允许2或3。其他内容不能放入图组。");
      }
    }
    if (images > 50) throw new AppError(413, "TOO_MANY_IMAGES", "正文最多50张图片。");
  });
}
export function documentMediaIds(tree: Root) {
  const ids = new Set<string>();
  visit(tree, node => {
    const src = node.type === "image" ? node.url : node.type === "leafDirective" && node.name === "image" ? directiveAttributes(node).src : null;
    if (src) { const id = localMediaId(src); if (id) ids.add(id); }
  });
  return [...ids];
}
