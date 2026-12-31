// The reader, editor and statistics share the same calendar, independent of the host time zone.
export const siteTimeZone = "Asia/Shanghai";
const day = new Intl.DateTimeFormat("zh-CN", { timeZone: siteTimeZone, year: "numeric", month: "2-digit", day: "2-digit" });
const clock = new Intl.DateTimeFormat("zh-CN", { timeZone: siteTimeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

type Instant = Date | string;
const asDate = (value: Instant) => typeof value === "string" ? new Date(value) : value;

/** Calendar keys used by SQLite and date inputs: 2026-12-08. */
export const localDay = (value: Instant) => day.format(asDate(value)).replaceAll("/", "-");
/** Text displayed on the site: 2026.12.08 and 2026.12.08 14:05. */
export const fullDay = (value: Instant) => day.format(asDate(value)).replaceAll("/", ".");
/** Calendar parts used by article lists: the year becomes a group heading, rows show MM.DD. */
export const yearOf = (value: Instant) => fullDay(value).slice(0, 4);
export const monthDay = (value: Instant) => fullDay(value).slice(5);
export function fullDateTime(value: Instant) {
  const date = asDate(value);
  return `${fullDay(date)} ${clock.format(date)}`;
}
/** Native datetime-local controls expect a wall time, not an ISO timestamp. */
export function dateTimeInput(value: Instant | null) {
  if (!value) return "";
  const date = asDate(value);
  return `${localDay(date)}T${clock.format(date)}`;
}
/** Interpret the editor's wall time in UTC+8 even when the browser is in another zone. */
export function parseDateTimeInput(value: string) {
  if (!value) return null;
  const instant = new Date(`${value}+08:00`);
  return Number.isNaN(instant.getTime()) ? null : instant.toISOString();
}
/** Compact: "14:05" today, "12.08" this year, "2025.12.08" before. */
export function shortDate(value: Instant, now = new Date()) {
  const date = asDate(value);
  const label = fullDay(date), today = fullDay(now);
  if (label === today) return clock.format(date);
  return label.slice(0, 4) === today.slice(0, 4) ? label.slice(5) : label;
}
