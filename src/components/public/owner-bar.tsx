"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const links = [["/admin/posts", "文章"], ["/admin/moments", "小记"], ["/admin/media", "媒体"], ["/admin/settings", "设置"]] as const;

/** The page being read, opened in the admin: an article's editor, or the settings holding the about page. */
function editTarget(path: string) {
  const post = path.match(/^\/posts\/([a-z0-9-]+)$/);
  if (post) return { href: `/admin/posts/by-slug/${post[1]}`, label: "编辑本文" };
  if (path === "/about") return { href: "/admin/settings", label: "编辑关于" };
  return null;
}

// Rendered only for the signed-in owner (the public layout checks the session on the server); readers
// never receive it. It sits in the grey band above the paper instead of crowding the reading header.
// Admin pages are not prefetched: they would be fetched on every page the owner reads.
export function OwnerBar() {
  const target = editTarget(usePathname());
  return <nav className="owner-bar" aria-label="后台导航">
    <div className="owner-bar-links">
      <span className="owner-bar-label" aria-hidden="true">后台</span>
      {links.map(([href, label]) => <Link key={href} href={href} prefetch={false}>{label}</Link>)}
    </div>
    {target && <Link href={target.href} prefetch={false} className="owner-bar-edit">{target.label}</Link>}
  </nav>;
}
