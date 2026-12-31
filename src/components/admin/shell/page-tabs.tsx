"use client";

import Link from "next/link";

export type PageTab = { href: string; label: string; current?: boolean };

/** Addressable tabs: each tab has a real URL, so reload, back/forward and bookmarks all work. */
export function PageTabs({ label, tabs, onNavigate, variant = "line" }: { label: string; tabs: PageTab[]; onNavigate?: (href: string) => void | Promise<void>; variant?: "line" | "segmented" }) {
  return <nav className={`lk-page-tabs${variant === "segmented" ? " lk-page-tabs-segmented" : ""}`} aria-label={label}>
    {tabs.map(tab => <Link key={tab.href} href={tab.href} prefetch={false} className="lk-page-tab" aria-current={tab.current ? "page" : undefined}
      onClick={event => {
        if (!onNavigate || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
        event.preventDefault();
        void Promise.resolve(onNavigate(tab.href));
      }}>{tab.label}</Link>)}
  </nav>;
}
