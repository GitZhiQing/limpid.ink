"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LinkLabel } from "./links";

const items = [["/", "首页"], ["/archive", "归档"], ["/moments", "小记"], ["/about", "关于"]] as const;
// Four small pages on every screen: fetch them whole in advance so switching between them is instant.
export function Navigation() {
  const pathname = usePathname();
  return <nav className="navigation" aria-label="博客导航">{items.map(([href, label]) => <Link key={href} href={href} prefetch aria-current={pathname === href || (href === "/archive" && pathname.startsWith("/posts/")) || (href === "/moments" && pathname.startsWith("/moments/")) ? "page" : undefined}><LinkLabel>{label}</LinkLabel></Link>)}</nav>;
}
