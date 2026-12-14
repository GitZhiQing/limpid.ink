/* Words and dates shared by the admin pages. */

/** Publication and outstanding edits are distinct, even though the API encodes both in status. */
export const statusLabels = { draft: "草稿", published: "已发布", changed: "已发布 · 有未发布改动", withdrawn: "已撤回" } as const;
/** What a state means, for the tooltip where the short word is not enough. */
export const statusHints = { draft: "从未发布", published: "公开版就是当前草稿", changed: "有未发布的修改", withdrawn: "撤回了，公开页面不再显示" } as const;

const zone = "Asia/Shanghai";
const dayFormat = new Intl.DateTimeFormat("zh-CN", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
const shortFormat = new Intl.DateTimeFormat("zh-CN", { timeZone: zone, month: "2-digit", day: "2-digit" });
const timeFormat = new Intl.DateTimeFormat("zh-CN", { timeZone: zone, hour: "2-digit", minute: "2-digit", hour12: false });
const yearFormat = new Intl.DateTimeFormat("zh-CN", { timeZone: zone, year: "numeric" });

/** 2026.12.08 */
export const fullDay = (value: string | Date) => dayFormat.format(new Date(value)).replaceAll("/", ".");
/** 2026.12.08 14:05 */
export const fullDateTime = (value: string | Date) => `${fullDay(value)} ${timeFormat.format(new Date(value))}`;
/** Compact: "14:05" today, "12.08" this year, "2025.12.08" before. */
export function shortDate(value: string | Date, now = new Date()) {
  const date = new Date(value);
  if (fullDay(date) === fullDay(now)) return timeFormat.format(date);
  if (yearFormat.format(date) === yearFormat.format(now)) return shortFormat.format(date).replaceAll("/", ".");
  return fullDay(date);
}
