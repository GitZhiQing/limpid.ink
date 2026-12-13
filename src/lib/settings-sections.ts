/* The settings pages (plan 4.2, 2026-12-14): one place for the site, the account and maintenance,
   each section at /admin/settings/<section>. */

export const settingsSections = [
  { key: "site", label: "站点", group: "博客" },
  { key: "home", label: "首页", group: "博客" },
  { key: "about", label: "关于", group: "博客" },
  { key: "account", label: "账号", group: "账号" },
  { key: "sessions", label: "登录设备", group: "账号" },
  { key: "backups", label: "备份", group: "维护" },
  { key: "checks", label: "数据检查", group: "维护" },
  { key: "audit", label: "操作记录", group: "维护" }
] as const;
export type SettingsSection = typeof settingsSections[number]["key"];
export const isSettingsSection = (value: string): value is SettingsSection => settingsSections.some(section => section.key === value);
export const sectionLabel = (key: SettingsSection) => settingsSections.find(section => section.key === key)!.label;

/** Where an old address goes: /admin/account, /admin/maintenance?tab=… */
export function legacySection(path: "settings" | "account" | "maintenance", tab?: string | null): SettingsSection {
  if (path === "account") return "account";
  if (path === "maintenance") return tab === "checks" || tab === "sessions" || tab === "audit" ? tab : "backups";
  return "site";
}
