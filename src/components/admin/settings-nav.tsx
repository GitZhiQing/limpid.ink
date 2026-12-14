"use client";

import Link from "next/link";
import { useSelectedLayoutSegment } from "next/navigation";
import { settingsSections } from "@/lib/settings-sections";

/** The settings pages (站点 / 账号 / 维护). A column at the left on wide screens; a row on narrow ones. */
export function SettingsNav() {
  const current = useSelectedLayoutSegment();
  return <nav className="lk-settings-nav" aria-label="设置">
    {settingsSections.map(section => <Link key={section.key} href={`/admin/settings/${section.key}`} className="lk-settings-link" aria-current={current === section.key ? "page" : undefined}>{section.label}</Link>)}
  </nav>;
}
