"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

const legacyAnchors: Record<string, string> = {
  "#comments": "#comments",
  "#views": "#views",
  "#writing": "#writing",
  "#home": "#home",
  "#agent-skills": "#agent-skills",
  "#data": "#data",
  "#sessions": "#sessions",
  "#about": "/admin/posts/about"
};

/** Old section URLs cannot send their hash to the server, so the browser redirect keeps it. */
export function LegacySettingsRedirect({ section }: { section: string }) {
  const router = useRouter();
  useEffect(() => {
    const legacy = legacyAnchors[location.hash];
    const target = legacy ? (legacy.startsWith("/") ? legacy : `/admin/settings${legacy}`) : `/admin/settings#settings-${section}`;
    router.replace(target);
  }, [router, section]);
  return <p className="lk-empty-pane" role="status">正在前往设置…</p>;
}
