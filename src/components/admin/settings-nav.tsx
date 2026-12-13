"use client";

import Link from "next/link";
import { useSelectedLayoutSegment } from "next/navigation";
import { settingsSections } from "@/lib/settings-sections";

/** The settings sections, grouped (博客 / 账号 / 维护). A column at the left on wide screens; a row
 *  that scrolls sideways on narrow ones. */
export function SettingsNav() {
  const current = useSelectedLayoutSegment();
  const groups = [...new Set(settingsSections.map(section => section.group))];
  return <nav className="lk-settings-nav" aria-label="设置">
    {groups.map(group => <div key={group} className="lk-settings-group" role="group" aria-label={group}>
      <p className="lk-settings-group-label" aria-hidden="true">{group}</p>
      {settingsSections.filter(section => section.group === group).map(section => <Link key={section.key} href={`/admin/settings/${section.key}`} className="lk-settings-link" aria-current={current === section.key ? "page" : undefined}>{section.label}</Link>)}
    </div>)}
  </nav>;
}
