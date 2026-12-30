import { z } from "zod";

export const COMMENT_LIMIT = 2000;
export const COMMENT_NAME_LIMIT = 24;
export const COMMENT_WEBSITE_LIMIT = 300;
export const commentPage = z.coerce.number().int().min(1).max(1_000_000).default(1);
const visibility = z.enum(["public", "private"]);
function isWebUrl(value: string) {
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password;
  } catch { return false; }
}
export const commentInput = z.object({
  name: z.preprocess(value => typeof value === "string" ? value.trim() : "",
    z.string().min(1, "请填写昵称。").max(COMMENT_NAME_LIMIT, `昵称最多 ${COMMENT_NAME_LIMIT} 个字符。`)
      .regex(/^[^\p{Cc}\p{Zl}\p{Zp}]*$/u, "昵称不能包含换行或控制字符。")),
  website: z.string().trim().max(COMMENT_WEBSITE_LIMIT, "网站链接过长。")
    .refine(value => value === "" || isWebUrl(value), "网站链接需要是 http:// 或 https:// 开头的完整网址。")
    .default("").transform(value => value || null),
  markdown: z.string().trim().min(1).max(COMMENT_LIMIT),
  parentId: z.uuid().nullable().default(null),
  visibility: visibility.default("public")
}).strict();
export const visibilityInput = z.object({ id: z.uuid(), visibility }).strict();
export const moderationInput = z.object({ id: z.uuid(), action: z.enum(["hide", "show", "pin", "unpin", "delete"]) }).strict();
export const commentFilter = z.enum(["all", "public", "private", "hidden", "pinned"]);
export type CommentFilter = z.infer<typeof commentFilter>;
export type Moderation = z.infer<typeof moderationInput>;

type CommentBase = {
  id: string; name: string; website: string | null; createdAt: string; visibility: z.infer<typeof visibility>; pinned: boolean;
  replyTo: { name: string; excerpt: string } | null;
};
export type ReaderComment = CommentBase & { html: string; mine: boolean };
export type ManagedComment = CommentBase & { markdown: string; hidden: boolean; articleId: string; title: string };
export type CommentPage<T> = { items: T[]; page: number; pages: number; total: number };
export type ModerationPage = CommentPage<ManagedComment> & { counts: Record<CommentFilter, number>; enabled: boolean };
