// One browser-level appearance choice is shared by the public site and the admin. "system" keeps no
// attribute and no cookie: the CSS prefers-color-scheme block decides, so the first paint needs no
// client script and still works when JavaScript is unavailable.
export const THEME_COOKIE = "limpid-theme";

export type ThemeChoice = "system" | "light" | "dark";

export function normalizeTheme(value: string | undefined): ThemeChoice {
  return value === "light" || value === "dark" ? value : "system";
}

/** The explicit attribute written on <html>; system leaves it out for the CSS media query. */
export function themeAttribute(choice: ThemeChoice): "light" | "dark" | undefined {
  return choice === "system" ? undefined : choice;
}
