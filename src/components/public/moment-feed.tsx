"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { type MomentPage, type PublicMoment } from "@/lib/management";
import { MediaGallery } from "./media-gallery";

function Moment({ item }: { item: PublicMoment }) {
  const label = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(item.publishedAt)).replaceAll("/", ".");
  return <article className="moment" id={`moment-${item.id}`} tabIndex={-1} aria-label={`小记 ${label}`}><time className="mono muted" dateTime={item.publishedAt}>{label}</time>{item.text && <p>{item.text}</p>}<MediaGallery images={item.images ?? []} /></article>;
}
export function MomentFeed({ initial }: { initial: MomentPage }) {
  const [items, setItems] = useState(initial.items);
  const [cursor, setCursor] = useState(initial.nextCursor);
  const [hasMore, setHasMore] = useState(initial.hasMore);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [hydrated, setHydrated] = useState(false);
  const active = useRef(false);
  const sentinel = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const end = useRef<HTMLParagraphElement>(null);
  const generation = useRef(0);
  const pendingFocus = useRef<string | null>(null);
  const next = useRef<(manual: boolean) => Promise<void>>(async () => {});
  useEffect(() => { setHydrated(true); return () => { generation.current++; }; }, []);
  useLayoutEffect(() => {
    const id = pendingFocus.current;
    if (!id) return;
    const target = id === "end" ? end.current : document.getElementById(id);
    if (target) {
      pendingFocus.current = null;
      target.focus({ preventScroll: true }); target.scrollIntoView({ block: "start" });
    }
  }, [items, hasMore]);
  async function load(manual: boolean) {
    if (active.current || !hasMore || !cursor) return;
    active.current = true; setBusy(true); setError("");
    const current = generation.current;
    try {
      const response = await fetch(`/api/moments?cursor=${encodeURIComponent(cursor)}&limit=6`, { cache: "no-store" });
      if (!response.ok) throw new Error("加载失败，请重试。");
      const page = await response.json() as MomentPage;
      if (current !== generation.current) return;
      const present = new Set(items.map(item => item.id));
      const added = page.items.filter(item => !present.has(item.id));
      if (manual) pendingFocus.current = added.length ? `moment-${added[0].id}` : "end";
      setItems(value => [...value, ...added]); setCursor(page.nextCursor); setHasMore(page.hasMore);
    } catch (failure) {
      if (current === generation.current) setError(failure instanceof Error ? failure.message : "加载失败。");
    } finally { active.current = false; if (current === generation.current) setBusy(false); }
  }
  next.current = load;
  useEffect(() => {
    if (!hydrated || !hasMore || error || !sentinel.current) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting) && document.activeElement !== button.current) void next.current(false);
    }, { rootMargin: "100px" });
    observer.observe(sentinel.current);
    return () => observer.disconnect();
  }, [hydrated, cursor, hasMore, error]);
  return <section><h1 className="page-heading">小记</h1>
    <div aria-busy={busy}>{items.map(item => <Moment key={item.id} item={item} />)}</div>
    {!items.length && <p className="empty-state">暂无小记。</p>}
    <div className="feed-bottom">
      {hydrated && hasMore && <button className="text-button" ref={button} disabled={busy} onClick={() => void load(true)}>{busy ? "正在加载…" : error ? "重试加载" : "加载更早的小记"}</button>}
      {!hydrated && hasMore && <Link href={`/moments?cursor=${encodeURIComponent(cursor!)}`}>更早的小记</Link>}
      <p ref={end} tabIndex={-1} role="status" aria-live="polite">{error || (items.length ? hasMore ? `已加载 ${items.length} 条` : "没有更早的小记了。" : "")}</p>
    </div>
    <div className="feed-sentinel" ref={sentinel} aria-hidden="true" />
  </section>;
}
