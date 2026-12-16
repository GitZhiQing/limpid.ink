"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { archiveHref, parseArchive, type ArchiveFilters } from "@/lib/archive";
import type { TaxonomyItem, PublicPost } from "@/lib/content";
import { PostList } from "./post-list";
import { RestoreReadingScroll } from "./reading-links";
import { Icon } from "../icon";

type ArchiveResult = { items: PublicPost[]; matched: number; total: number; page: number; pages: number };
type ArchiveTaxonomy = { categories: TaxonomyItem[]; tags: TaxonomyItem[]; months: string[] };
export function ArchiveWorkspace({ initial, initialFilters, taxonomy }: { initial: ArchiveResult; initialFilters: ArchiveFilters; taxonomy: ArchiveTaxonomy }) {
  const params = useSearchParams();
  const filters = parseArchive(new URLSearchParams(params.toString()));
  const href = archiveHref(filters);
  const initialHref = archiveHref(initialFilters);
  const [result, setResult] = useState({ href: initialHref, value: initial });
  const [keyword, setKeyword] = useState(filters.q);
  const [hydrated, setHydrated] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const searchSession = useRef(false);
  const composing = useRef(false);
  const summary = useRef<HTMLParagraphElement>(null);
  const sequence = useRef(0);
  // The server rendered this exact list (and its page number held), so the first effect need not fetch it again.
  const rendered = useRef(initial.page === initialFilters.page);
  const current = result.href === href ? result.value : null;
  useEffect(() => { setHydrated(true); }, []);
  useEffect(() => {
    if (!composing.current) setKeyword(filters.q);
  }, [filters.q]);
  useEffect(() => {
    const pop = () => { searchSession.current = false; composing.current = false; setKeyword(parseArchive(new URLSearchParams(location.search)).q); };
    const leave = () => { searchSession.current = false; };
    window.addEventListener("popstate", pop); window.addEventListener("pagehide", leave);
    return () => { window.removeEventListener("popstate", pop); window.removeEventListener("pagehide", leave); };
  }, []);
  useEffect(() => {
    if (rendered.current) { rendered.current = false; if (result.href === href) return; }
    const request = ++sequence.current;
    const controller = new AbortController();
    setError("");
    const timer = window.setTimeout(async () => {
      try {
        const query = new URL(href, location.origin).search;
        const response = await fetch(`/api/posts${query}`, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error("暂时无法读取筛选结果，请重试。");
        const value = await response.json() as ArchiveResult;
        if (request !== sequence.current || controller.signal.aborted) return;
        if (value.page !== filters.page) {
          const corrected = archiveHref({ ...filters, page: value.page });
          window.history.replaceState(null, "", corrected);
          setResult({ href: corrected, value });
        } else setResult({ href, value });
      } catch (failure) {
        if (controller.signal.aborted || request !== sequence.current) return;
        setError(failure instanceof Error ? failure.message : "筛选失败，请重试。");
      }
    }, 180);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [href, retry]);
  function navigate(changes: Partial<ArchiveFilters>, typing = false) {
    const base = parseArchive(new URLSearchParams(location.search));
    const next = archiveHref({ ...base, q: keyword.trim(), ...changes, page: changes.page ?? 1 });
    if (typing) {
      if (next === location.pathname + location.search) return;
      window.history[searchSession.current ? "replaceState" : "pushState"](null, "", next);
      searchSession.current = true;
    } else {
      searchSession.current = false;
      if (next !== location.pathname + location.search) window.history.pushState(null, "", next);
    }
  }
  const shownCategories = [...taxonomy.categories, ...(filters.category && !taxonomy.categories.some(item => item.slug === filters.category) ? [{ id: "unknown", slug: filters.category, name: `未收录：${filters.category}` }] : [])];
  const shownTags = [...taxonomy.tags, ...filters.tags.filter(slug => !taxonomy.tags.some(item => item.slug === slug)).map(slug => ({ id: slug, name: `未收录：${slug}`, slug }))];
  const months = [...new Set([...taxonomy.months, ...(filters.month ? [filters.month] : [])])].sort().reverse();
  const conditions = [];
  if (filters.month) conditions.push(`时间：${filters.month}`);
  if (filters.category) conditions.push(`分类：${shownCategories.find(item => item.slug === filters.category)?.name ?? filters.category}`);
  if (filters.tags.length) conditions.push(`标签：${filters.tags.map(slug => `#${shownTags.find(item => item.slug === slug)?.name ?? slug}`).join(" ")}`);
  if (filters.q) conditions.push(`关键词：“${filters.q}”`);
  const status = [conditions.length ? conditions.join("，") : "未筛选", filters.order === "asc" ? "从旧到新" : "从新到旧", current ? `${current.matched} / ${current.total} 篇` : error ? "读取失败" : "筛选中…"].join("，");
  useEffect(() => {
    const element = summary.current;
    if (!element) return;
    const resize = () => { element.tabIndex = element.scrollWidth > element.clientWidth + 1 ? 0 : -1; };
    resize(); const observer = new ResizeObserver(resize); observer.observe(element);
    return () => observer.disconnect();
  }, [status]);
  return <section><h1 className="page-heading">归档</h1>
    <form action="/archive" method="get" className="archive-form" onSubmit={event => { event.preventDefault(); navigate({ q: keyword }); }}>
      <label className="archive-search form-field">关键词 · 标题与正文<input type="search" enterKeyHint="search" name="q" value={keyword} onChange={event => { setKeyword(event.target.value); if (!composing.current && !(event.nativeEvent as InputEvent).isComposing) navigate({ q: event.target.value }, true); }} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={event => { composing.current = false; setKeyword(event.currentTarget.value); navigate({ q: event.currentTarget.value }, true); }} onBlur={() => { searchSession.current = false; }} onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); navigate({ q: keyword }, true); searchSession.current = false; } }} placeholder="找一篇文章……" autoComplete="off" aria-controls="archive-list" /></label>
      <details className="archive-more">
        <summary><span className="disclosure-chevron" aria-hidden="true" />筛选</summary>
        <div className="archive-panel">
          <div className="archive-filters">
            <label className="form-field">时间<select name="month" value={filters.month} onChange={event => navigate({ month: event.target.value })}><option value="">全部时间</option>{months.map(month => <option key={month} value={month}>{month.replace("-", " 年 ")} 月</option>)}</select></label>
            <label className="form-field">分类<select name="category" value={filters.category} onChange={event => navigate({ category: event.target.value })}><option value="">全部分类</option>{shownCategories.map(item => <option key={item.slug} value={item.slug}>{item.name}</option>)}</select></label>
            <label className="form-field">排序<select name="order" value={filters.order} onChange={event => navigate({ order: event.target.value as "asc" | "desc" })}><option value="desc">从新到旧</option><option value="asc">从旧到新</option></select></label>
          </div>
      <fieldset className="archive-tags" aria-describedby="archive-tag-help"><legend>标签（同时匹配）</legend><p className="sr-only" id="archive-tag-help">可多选，文章须同时包含全部所选标签。再次点击取消，不选表示不限。</p><div className="tag-list">{shownTags.map(tag => hydrated ? <span key={tag.slug}><button type="button" className="tag-chip" aria-pressed={filters.tags.includes(tag.slug)} aria-label={tag.name} onClick={() => navigate({ tags: filters.tags.includes(tag.slug) ? filters.tags.filter(slug => slug !== tag.slug) : [...filters.tags, tag.slug] })}><span className="tag-text"><span className="tag-prefix" aria-hidden="true">#</span>{tag.name}</span></button>{filters.tags.includes(tag.slug) && <input type="hidden" name="tag" value={tag.slug} />}</span> : <label className="tag-chip" key={tag.slug}><input type="checkbox" className="sr-only" name="tag" value={tag.slug} defaultChecked={filters.tags.includes(tag.slug)} /><span className="tag-text"><span className="tag-prefix" aria-hidden="true">#</span>{tag.name}</span></label>)}</div></fieldset>
          {!hydrated && <div className="archive-submit"><button type="submit" className="text-button quiet">应用筛选</button></div>}
        </div>
      </details>
      <div className="results-toolbar"><p ref={summary} className="archive-summary" role="status" aria-live="polite" aria-label="当前筛选条件" title={status} onKeyDown={event => { const steps: Record<string, number> = { ArrowLeft: -80, ArrowRight: 80, Home: -event.currentTarget.scrollWidth, End: event.currentTarget.scrollWidth }; if (event.key in steps && !event.ctrlKey && !event.metaKey) { event.preventDefault(); event.currentTarget.scrollLeft += steps[event.key]; } }}>{status}</p>{hydrated ? <button type="button" className="text-button quiet" onClick={() => { composing.current = false; setKeyword(""); navigate({ category: "", tags: [], month: "", q: "", order: "desc", page: 1 }); }}>清除筛选</button> : <Link href="/archive" className="text-button quiet">清除筛选</Link>}</div>
    </form>
    {error && <p className="error" role="alert">{error} <button className="text-button quiet" onClick={() => setRetry(value => value + 1)}>重试</button></p>}
    <div id="archive-list" aria-busy={!current && !error}>{current && <PostList items={current.items} label="归档文章" />}</div>
    {current && !current.items.length && <p className="empty-state">没有找到匹配的文章。可以换个词，或清除筛选。</p>}
    {/* Pages turn in place through /api/posts; the links only serve readers without JavaScript, so they are not prefetched. */}
    {current && current.pages > 1 && <nav className="pager archive-pagination" aria-label="文章分页">
      {current.page > 1
        ? <Link href={archiveHref({ ...filters, page: current.page - 1 })} scroll={false} prefetch={false} className="arrow-link" onClick={event => { event.preventDefault(); navigate({ page: current.page - 1 }); }}><Icon name="previous" /><span className="arrow-link-label">上一页</span></Link>
        : <span className="pager-gap arrow-link" aria-hidden="true"><Icon name="previous" /><span className="arrow-link-label">上一页</span></span>}
      <span className="pager-status">{current.page} / {current.pages}</span>
      {current.page < current.pages
        ? <Link href={archiveHref({ ...filters, page: current.page + 1 })} scroll={false} prefetch={false} className="arrow-link" onClick={event => { event.preventDefault(); navigate({ page: current.page + 1 }); }}><span className="arrow-link-label">下一页</span><Icon name="next" /></Link>
        : <span className="pager-gap arrow-link" aria-hidden="true"><span className="arrow-link-label">下一页</span><Icon name="next" /></span>}
    </nav>}
    <RestoreReadingScroll ready={!!current} />
  </section>;
}
