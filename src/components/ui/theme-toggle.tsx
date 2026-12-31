"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/icon";
import { THEME_COOKIE } from "@/lib/theme";

const THEME_EVENT = "limpid-theme-change";

function isDark() {
  const explicit = document.documentElement.dataset.theme;
  if (explicit === "dark") return true;
  if (explicit === "light") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

// One button, two states. With no cookie the first paint still follows the system through CSS; the
// button's icon is chosen by CSS too, so it is correct before hydration. The first click writes the
// opposite explicit theme, and every later click flips it. The same cookie is shared by both surfaces.
export function ThemeToggle({ className = "" }: { className?: string }) {
  const [dark, setDark] = useState(false);

  useEffect(() => {
    const sync = () => setDark(isDark());
    sync();
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", sync);
    window.addEventListener(THEME_EVENT, sync);
    return () => {
      media.removeEventListener("change", sync);
      window.removeEventListener(THEME_EVENT, sync);
    };
  }, []);

  function toggle() {
    const root = document.documentElement;
    const next = isDark() ? "light" : "dark";
    const secure = location.protocol === "https:" ? "; Secure" : "";
    root.dataset.theme = next;
    root.dataset.themeChoice = next;
    document.cookie = `${THEME_COOKIE}=${next}; Max-Age=31536000; Path=/; SameSite=Lax${secure}`;
    setDark(next === "dark");
    window.dispatchEvent(new Event(THEME_EVENT));
  }

  return <button type="button" className={`theme-toggle ${className}`.trim()} aria-label="深色模式" aria-pressed={dark}
    title={dark ? "切换到浅色" : "切换到深色"} onClick={toggle}>
    <Icon name="sun" className="theme-icon theme-icon-light" />
    <Icon name="moon" className="theme-icon theme-icon-dark" />
  </button>;
}
