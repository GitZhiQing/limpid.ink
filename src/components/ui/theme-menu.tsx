"use client";

import { useEffect, useRef, useState } from "react";
import { Icon, type IconName } from "@/components/icon";
import { normalizeTheme, THEME_COOKIE, type ThemeChoice } from "@/lib/theme";

const options: { value: ThemeChoice; label: string; icon: IconName }[] = [
  { value: "system", label: "跟随系统", icon: "monitor" },
  { value: "light", label: "浅色", icon: "sun" },
  { value: "dark", label: "深色", icon: "moon" }
];

// A native disclosure keeps this menu out of the reading page's JavaScript bundle: no Radix, no
// provider. Only the three choices and the cookie write are client code. The trigger icons are
// switched in CSS from the root's data-theme-choice, so they are right even before hydration.
export function ThemeMenu({ className = "" }: { className?: string }) {
  const [choice, setChoice] = useState<ThemeChoice>("system");
  const details = useRef<HTMLDetailsElement>(null);
  const trigger = useRef<HTMLElement>(null);

  useEffect(() => {
    setChoice(normalizeTheme(document.documentElement.dataset.themeChoice));
    const close = (event: Event) => {
      const box = details.current;
      if (!box?.open) return;
      if (event.type === "keydown") {
        if ((event as KeyboardEvent).key !== "Escape") return;
        box.open = false;
        trigger.current?.focus();
      } else if (!box.contains(event.target as Node)) box.open = false;
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", close); };
  }, []);

  function apply(next: ThemeChoice) {
    const root = document.documentElement;
    const secure = location.protocol === "https:" ? "; Secure" : "";
    if (next === "system") {
      root.removeAttribute("data-theme");
      document.cookie = `${THEME_COOKIE}=; Max-Age=0; Path=/; SameSite=Lax${secure}`;
    } else {
      root.dataset.theme = next;
      document.cookie = `${THEME_COOKIE}=${next}; Max-Age=31536000; Path=/; SameSite=Lax${secure}`;
    }
    root.dataset.themeChoice = next;
    setChoice(next);
    if (details.current) details.current.open = false;
    trigger.current?.focus();
  }

  const current = options.find(option => option.value === choice) ?? options[0];
  return <details className={`theme-menu ${className}`.trim()} ref={details} onToggle={event => {
    if (event.currentTarget.open) setChoice(normalizeTheme(document.documentElement.dataset.themeChoice));
  }}>
    <summary ref={trigger} className="theme-trigger" aria-label={`外观：${current.label}`} title={`外观：${current.label}`}>
      {options.map(option => <Icon key={option.value} name={option.icon} className={`theme-icon theme-icon-${option.value}`} />)}
    </summary>
    <div className="theme-pop" role="group" aria-label="外观">
      {options.map(option => <button key={option.value} type="button" className="theme-option" aria-pressed={choice === option.value} onClick={() => apply(option.value)}>
        <Icon name={option.icon} />
        <span>{option.label}</span>
        <Icon name="check" className="theme-check" />
      </button>)}
    </div>
  </details>;
}
