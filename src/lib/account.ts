import { z } from "zod";

// Shared by the first-start setup page and its API route.
export const accountEmailSchema = z.email("请输入有效的邮箱。").max(254, "邮箱过长。");
export const accountPasswordSchema = z.string().min(12, "密码至少 12 个字符。").max(128, "密码最多 128 个字符。");

export const setupSchema = z.object({ email: accountEmailSchema, password: accountPasswordSchema }).strict();
export type SetupInput = z.infer<typeof setupSchema>;

