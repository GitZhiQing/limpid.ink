import { z } from "zod";

// Shared by the first-start setup page, the account page and their API routes.
export const accountEmailSchema = z.email("请输入有效的邮箱。").max(254, "邮箱过长。");
export const accountPasswordSchema = z.string().min(12, "密码至少 12 个字符。").max(128, "密码最多 128 个字符。");
const currentPassword = z.string().min(1, "请输入当前密码。").max(128);

export const setupSchema = z.object({ email: accountEmailSchema, password: accountPasswordSchema }).strict();
export type SetupInput = z.infer<typeof setupSchema>;

export const accountChangeSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("email"), currentPassword, email: accountEmailSchema }).strict(),
  z.object({ action: z.literal("password"), currentPassword, password: accountPasswordSchema }).strict()
]);
export type AccountChange = z.infer<typeof accountChangeSchema>;
export type AccountData = { email: string; otherSessionsRevoked?: number };
