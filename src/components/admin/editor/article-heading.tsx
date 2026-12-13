"use client";

import { useCallback, useMemo, useRef } from "react";
import type { ArticleListItem, DraftInput, SlugMode } from "@/lib/content";
import { liveCategories, liveTags, useCreateTerm, useTaxonomy } from "./taxonomy-state";
import { CategoryPicker } from "./category-picker";
import { TagInput } from "./tag-input";
import { SlugField } from "./slug-field";
import { DatePopover } from "./date-popover";
import { usePosts } from "../posts/article-list";
import type { Term } from "@/lib/taxonomy";

/* Above the writing area (plan 5.4): the title in the reading face, then one line like the public
   article's — date / category / #tags — each part its own control. A second line (address, pin to
   the home page) shows while the pointer or focus is in the heading, and always when it has
   something other than the defaults. */

export function ArticleHeading({ draft, slugMode, firstPublishedAt, publicSlug, slugError, disabled, set, setSlug, toBody }: {
  draft: DraftInput; slugMode: SlugMode; firstPublishedAt: string | null; publicSlug: string | null; slugError?: string; disabled?: boolean;
  set: <K extends keyof DraftInput>(key: K, value: DraftInput[K]) => void;
  setSlug: (slug: string, mode: SlugMode) => void;
  /** Move the caret into the writing area. */
  toBody: () => void;
}) {
  const taxonomy = useTaxonomy();
  const createTerm = useCreateTerm();
  const posts = usePosts();
  const categories = liveCategories(taxonomy.data);
  const tags = liveTags(taxonomy.data);
  const categoryButton = useRef<HTMLButtonElement>(null);
  const tagField = useRef<HTMLSpanElement>(null);
  const category = categories.find(item => item.id === draft.categoryId) ?? null;
  const published = !!firstPublishedAt;

  // "常一起用": how often each tag appears with the chosen ones across live articles.
  const together = useCallback((chosen: string[]): Term[] => {
    if (!chosen.length) return [];
    const scores = new Map<string, number>();
    for (const item of (posts.data?.items ?? []) as ArticleListItem[]) {
      const ids = item.tags.map(tag => tag.id);
      if (!chosen.some(id => ids.includes(id))) continue;
      for (const id of ids) if (!chosen.includes(id)) scores.set(id, (scores.get(id) ?? 0) + 1);
    }
    return tags.filter(tag => scores.has(tag.id)).sort((a, b) => scores.get(b.id)! - scores.get(a.id)! || b.count - a.count);
  }, [posts.data, tags]);
  const text = useMemo(() => `${draft.title}\n${draft.markdown}`.slice(0, 20000), [draft.title, draft.markdown]);
  // Non-default values keep the second line in view: pinned, an address typed by hand (before it is
  // published; after, every address is fixed), or an address someone else has.
  const extra = !!draft.pinned || (!published && slugMode === "manual") || !!slugError;

  return <header className="lk-heading" data-extra={extra || undefined}>
    <label className="lk-title-field">
      <span className="sr-only">文章标题</span>
      {draft.pinned && <span className="lk-title-pin" aria-hidden="true">[置顶]</span>}
      <textarea className="lk-title" rows={1} value={draft.title} placeholder="无标题" maxLength={200} disabled={disabled} aria-label="文章标题"
        onChange={event => set("title", event.target.value.replace(/\n/g, " "))}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === "Enter") { event.preventDefault(); toBody(); }
          if (event.key === "Tab" && !event.shiftKey) { event.preventDefault(); categoryButton.current?.focus(); }
        }} />
    </label>
    <p className="lk-meta">
      <span className="lk-meta-item"><DatePopover firstPublishedAt={firstPublishedAt} publishedAt={draft.publishedAt} disabled={disabled} onChange={value => set("publishedAt", value)} /></span>
      <span className="lk-meta-item">
        <CategoryPicker categories={categories} value={draft.categoryId} disabled={disabled}
          onChange={id => { set("categoryId", id); requestAnimationFrame(() => tagField.current?.querySelector<HTMLInputElement>("input")?.focus()); }}
          onCreate={async (name, slug) => (await createTerm("category", name, slug || undefined)).id}
          trigger={<button ref={categoryButton} type="button" className="lk-meta-button" data-empty={!category || undefined} disabled={disabled} aria-label={category ? `分类：${category.name}` : "分类：未分类"}
            onKeyDown={event => { if (event.key === "Tab" && !event.shiftKey) { event.preventDefault(); tagField.current?.querySelector<HTMLInputElement>("input")?.focus(); } }}>{category?.name ?? "未分类"}</button>} />
      </span>
      <span className="lk-meta-item lk-meta-tags" ref={tagField} data-empty={!draft.tagIds.length || undefined}>
        <TagInput tags={tags} selected={draft.tagIds} disabled={disabled} text={text} together={together}
          onChange={ids => set("tagIds", ids)}
          onCreate={async name => (await createTerm("tag", name)).id}
          onLeave={toBody} />
      </span>
    </p>
    <p className="lk-meta lk-meta-second">
      <SlugField slug={draft.slug} mode={slugMode} title={draft.title} published={published} originalSlug={publicSlug} error={slugError} disabled={disabled} onChange={setSlug} />
      <label className="lk-pin-toggle"><input type="checkbox" checked={draft.pinned} disabled={disabled} onChange={event => set("pinned", event.target.checked)} />首页置顶</label>
    </p>
  </header>;
}
