/** Old settings links stay usable, but obsolete backup IDs never reopen an action. */
export const dataSettings = "/admin/settings/site#data";
const moved: Record<string, string> = {
  home: "/admin/settings/site#home",
  about: "/admin/settings/site#about",
  sessions: "/admin/settings/account#sessions",
  maintenance: dataSettings,
  backups: dataSettings,
  checks: dataSettings,
  audit: dataSettings
};

export const movedSection = (key: string) => Object.hasOwn(moved, key) ? moved[key] : null;
export const legacyMaintenance = (tab: string | string[] | undefined) => tab === "sessions" ? moved.sessions : dataSettings;
