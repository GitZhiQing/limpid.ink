"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const items = [["/", "首页"], ["/archive", "归档"], ["/moments", "小记"], ["/about", "关于"]] as const;
export function Navigation() {
  const pathname = usePathname();
  return <nav className="navigation" aria-label="博客导航">{items.map(([href, label]) => <Link key={href} href={href} aria-current={pathname === href || (href === "/archive" && pathname.startsWith("/posts/")) ? "page" : undefined}>{label}</Link>)}</nav>;
}
