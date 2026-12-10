"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { archiveHref, parseArchive } from "@/lib/archive";

const key = "limpid:reading-return";
function validSource(value: string) {
  if (value === "/") return value;
  if (value.startsWith("/archive") && !value.startsWith("//")) {
    const url = new URL(value, "http://local.test");
    if (url.pathname === "/archive") return archiveHref(parseArchive(url.searchParams));
  }
  return "/archive";
}
export function ReadingLink({ slug, children, className }: { slug: string; children: React.ReactNode; className?: string }) {
  return <Link href={`/posts/${slug}`} className={className} onClick={() => {
    if (location.pathname !== "/" && location.pathname !== "/archive") return;
    try { sessionStorage.setItem(key, JSON.stringify({ target: `/posts/${slug}`, href: validSource(location.pathname + location.search), y: window.scrollY })); }
    catch { /* Navigation and SSR reading still work without storage. */ }
  }}>{children}</Link>;
}
export function ReadingReturn() {
  const router = useRouter();
  const [source, setSource] = useState({ href: "/archive", y: 0 });
  useEffect(() => {
    try {
      const stored = JSON.parse(sessionStorage.getItem(key) ?? "null");
      if (stored?.target === location.pathname && typeof stored.href === "string" && Number.isFinite(stored.y)) {
        setSource({ href: validSource(stored.href), y: Math.max(0, stored.y) });
      }
    } catch { /* Direct links return to archive. */ }
  }, []);
  return <Link href={source.href} scroll={false} className="reading-return arrow-link" onClick={event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    try { sessionStorage.setItem("limpid:restore-scroll", JSON.stringify(source)); } catch { /* optional */ }
    router.push(source.href, { scroll: false });
  }}><span className="arrow-link-label"><span aria-hidden="true">←</span>{" "}{source.href === "/" ? "返回首页" : "返回归档"}</span></Link>;
}
export function RestoreReadingScroll({ ready = true }: { ready?: boolean }) {
  useEffect(() => {
    if (!ready) return;
    let frame = 0;
    try {
      const stored = JSON.parse(sessionStorage.getItem("limpid:restore-scroll") ?? "null");
      if (stored && validSource(stored.href) === location.pathname + location.search && Number.isFinite(stored.y)) {
        sessionStorage.removeItem("limpid:restore-scroll");
        frame = requestAnimationFrame(() => { window.scrollTo(0, Math.max(0, stored.y)); });
      }
    } catch { /* Native browser back/forward restoration remains available. */ }
    return () => cancelAnimationFrame(frame);
  }, [ready]);
  return null;
}
