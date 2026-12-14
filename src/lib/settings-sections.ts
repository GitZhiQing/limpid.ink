/* The settings: three pages, each at /admin/settings/<section>. A page is several parts, one under
   another; a part that used to be a page of its own keeps an anchor (#home, #sessions, …). */

export const settingsSections = [
  { key: "site", label: "站点" },
  { key: "account", label: "账号" },
  { key: "maintenance", label: "维护" }
] as const;
export type SettingsSection = typeof settingsSections[number]["key"];
export const isSettingsSection = (value: string): value is SettingsSection => settingsSections.some(section => section.key === value);
export const sectionLabel = (key: SettingsSection) => settingsSections.find(section => section.key === key)!.label;

/** A place in the settings: a page, and optionally the part of it to scroll to. */
export type SettingsPlace = { section: SettingsSection; part?: string };

// The sections that used to be pages of their own, and where they are now.
const moved: Record<string, SettingsPlace> = {
  home: { section: "site", part: "home" },
  about: { section: "site", part: "about" },
  sessions: { section: "account", part: "sessions" },
  backups: { section: "maintenance" },
  checks: { section: "maintenance", part: "checks" },
  audit: { section: "maintenance", part: "audit" }
};
/** Where an old section address (/admin/settings/home, …) leads now; null when it never was one. */
export const movedSection = (key: string): SettingsPlace | null => Object.hasOwn(moved, key) ? moved[key] : null;

/** The address of a place, with an optional query (such as item=…) before the anchor. */
export function settingsHref({ section, part }: SettingsPlace, query = "") {
  return `/admin/settings/${section}${query ? `?${query}` : ""}${part ? `#${part}` : ""}`;
}

/** Where an old address goes: /admin/settings, /admin/account, /admin/maintenance?tab=… */
export function legacySection(path: "settings" | "account" | "maintenance", tab?: string | null): SettingsPlace {
  if (path === "account") return { section: "account" };
  if (path === "maintenance") return tab === "checks" || tab === "sessions" || tab === "audit" ? moved[tab] : { section: "maintenance" };
  return { section: "site" };
}
