"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { archiveHref, parseArchive } from "@/lib/archive";
import { LinkLabel, PageLink } from "./links";
import { Icon } from "../icon";

const key = "limpid:reading-return";
const readerScroller = () => document.querySelector<HTMLElement>(".reader-scroll");
function validSource(value: string) {
  if (value === "/") return value;
  if (value.startsWith("/archive") && !value.startsWith("//")) {
    const url = new URL(value, "http://local.test");
    if (url.pathname === "/archive") return archiveHref(parseArchive(url.searchParams));
  }
  return "/archive";
}
export function ReadingLink({ slug, children, className, eager = false }: { slug: string; children: React.ReactNode; className?: string; eager?: boolean }) {
  return <PageLink href={`/posts/${slug}`} className={className} eager={eager} onClick={() => {
    if (location.pathname !== "/" && location.pathname !== "/archive") return;
    try { sessionStorage.setItem(key, JSON.stringify({ target: `/posts/${slug}`, href: validSource(location.pathname + location.search), y: readerScroller()?.scrollTop ?? window.scrollY })); }
    catch { /* Navigation and SSR reading still work without storage. */ }
  }}><LinkLabel>{children}</LinkLabel></PageLink>;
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
  // The list the reader came from is fetched whole in advance, so going back is instant.
  return <Link href={source.href} prefetch scroll={false} className="reading-return arrow-link" onClick={event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    try { sessionStorage.setItem("limpid:restore-scroll", JSON.stringify(source)); } catch { /* optional */ }
    router.push(source.href, { scroll: false });
  }}><Icon name="back" /><span className="arrow-link-label">{source.href === "/" ? "返回首页" : "返回归档"}</span></Link>;
}
export function RestoreReadingScroll({ ready = true }: { ready?: boolean }) {
  useEffect(() => {
    if (!ready) return;
    let frame = 0;
    try {
      const stored = JSON.parse(sessionStorage.getItem("limpid:restore-scroll") ?? "null");
      if (stored && validSource(stored.href) === location.pathname + location.search && Number.isFinite(stored.y)) {
        sessionStorage.removeItem("limpid:restore-scroll");
        frame = requestAnimationFrame(() => {
          const element = readerScroller();
          if (element) element.scrollTop = Math.max(0, stored.y);
          else window.scrollTo(0, Math.max(0, stored.y));
        });
      }
    } catch { /* Native browser back/forward restoration remains available. */ }
    return () => cancelAnimationFrame(frame);
  }, [ready]);
  return null;
}
