"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../../icon";
import { Popover } from "../ui/popover";
import type { ArticleListItem, DraftInput, SlugMode } from "@/lib/content";
import { liveCategories, liveTags, useCreateTerm, useTaxonomy } from "./taxonomy-state";
import { CategoryPicker } from "./category-picker";
import { TagInput } from "./tag-input";
import { SlugField } from "./slug-field";
import { DatePopover } from "./date-popover";
import { usePosts } from "../posts/article-list";
import type { Term } from "@/lib/taxonomy";

/** Keep the writing surface still: the property row never grows on hover or keyboard focus. */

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
  const [tagsOpen, setTagsOpen] = useState(false);
  const leaveTags = useRef(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const selected = useMemo(() => tags.filter(tag => draft.tagIds.includes(tag.id)).sort((a, b) => a.slug.localeCompare(b.slug)), [tags, draft.tagIds]);
  const tagNames = selected.map(tag => tag.name).join("、");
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
  const optionsLabel = slugError ? "网址需修改" : draft.pinned ? "已置顶" : "网址与置顶";

  return <header className="lk-heading">
    <label className="lk-title-field">
      <span className="sr-only">文章标题</span>
      <TitleInput value={draft.title} autoFocus={!draft.title && !draft.markdown && !published} disabled={disabled}
        onChange={value => set("title", value)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === "Enter") { event.preventDefault(); toBody(); }
          if (event.key === "Tab" && !event.shiftKey) { event.preventDefault(); categoryButton.current?.focus(); }
        }} />
    </label>
    <div className="lk-meta" role="group" aria-label="文章属性">
      <DatePopover firstPublishedAt={firstPublishedAt} publishedAt={draft.publishedAt} disabled={disabled} onChange={value => set("publishedAt", value)} />
      <CategoryPicker categories={categories} value={draft.categoryId} disabled={disabled}
        onChange={id => set("categoryId", id)}
        onCreate={async (name, slug) => (await createTerm("category", name, slug || undefined)).id}
        trigger={<button ref={categoryButton} type="button" className="lk-meta-button lk-meta-category" disabled={disabled} title={category?.name ?? "选择分类"} aria-label={`分类：${category?.name ?? "未分类"}`}
          onKeyDown={event => { if (event.key === "Tab" && !event.shiftKey) { event.preventDefault(); setTagsOpen(true); } }}>
          <Icon name="categories" /><span className="lk-meta-text">{category?.name ?? "未分类"}</span>
        </button>} />
      <Popover label="编辑标签" className="lk-tag-pop" open={tagsOpen} onOpenChange={setTagsOpen}
        onCloseAutoFocus={event => {
          if (!leaveTags.current) return;
          event.preventDefault(); leaveTags.current = false; toBody();
        }}
        trigger={<button type="button" className="lk-meta-button lk-meta-tags" disabled={disabled} title={tagNames || "添加标签"} aria-label={tagNames ? `标签：${tagNames}` : "添加标签"}>
          <Icon name="tags" />
          <span className="lk-meta-text">{selected[0]?.name ?? <><span className="lk-meta-wide">添加</span>标签</>}</span>
          {selected.length > 1 && <span className="lk-meta-count">+{selected.length - 1}</span>}
        </button>}>
        <TagInput tags={tags} selected={draft.tagIds} disabled={disabled} text={text} together={together}
          onChange={ids => set("tagIds", ids)}
          onCreate={async name => (await createTerm("tag", name)).id}
          onLeave={() => { leaveTags.current = true; setTagsOpen(false); }} />
      </Popover>
      <span className="lk-meta-divider" aria-hidden="true" />
      <Popover label="网址与置顶" className="lk-post-options" align="end" open={optionsOpen} onOpenChange={setOptionsOpen}
        trigger={<button type="button" className="lk-meta-button lk-meta-options" disabled={disabled} data-pinned={draft.pinned || undefined} data-error={!!slugError || undefined}
          aria-label="网址与置顶" title={slugError || (draft.pinned ? "网址与置顶 · 已置顶" : "网址与置顶")}>
          <Icon name={draft.pinned && !slugError ? "pin" : "properties"} /><span>{optionsLabel}</span>
        </button>}>
        <SlugField slug={draft.slug} mode={slugMode} title={draft.title} published={published} originalSlug={publicSlug} error={slugError} disabled={disabled} onChange={setSlug} />
        <label className="lk-pin-toggle">
          <span><strong>首页置顶</strong><small>{published ? "更新公开版后生效" : "发布后显示在首页顶部"}</small></span>
          <input type="checkbox" className="lk-switch" aria-label="首页置顶" checked={draft.pinned} disabled={disabled} onChange={event => set("pinned", event.target.checked)} />
        </label>
      </Popover>
    </div>
    {slugError && !optionsOpen && <p className="lk-slug-error" role="alert">{slugError} <button type="button" className="lk-link-button" onClick={() => setOptionsOpen(true)}>修改网址</button></p>}
  </header>;
}

/** Borderless title input with a drawn caret: the native caret is only 1px at heading sizes. */
function TitleInput({ value, onChange, onKeyDown, autoFocus, disabled }: {
  value: string; onChange: (value: string) => void; onKeyDown: (event: React.KeyboardEvent<HTMLTextAreaElement>) => void; autoFocus?: boolean; disabled?: boolean;
}) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const [caret, setCaret] = useState<{ left: number; top: number; height: number } | null>(null);
  const [composing, setComposing] = useState(false);

  const sync = useCallback(() => {
    const input = inputRef.current, mirror = mirrorRef.current;
    if (!input || !mirror) return;
    if (composing || disabled || document.activeElement !== input || input.selectionStart !== input.selectionEnd) { setCaret(null); return; }

    const computed = getComputedStyle(input);
    for (const property of ["font-family", "font-size", "font-weight", "font-style", "font-variation-settings", "font-kerning", "font-stretch", "line-height", "letter-spacing", "word-spacing", "text-transform", "text-indent", "text-rendering", "white-space", "overflow-wrap", "word-break", "tab-size", "padding-top", "padding-right", "padding-bottom", "padding-left", "border-top-width", "border-right-width", "border-bottom-width", "border-left-width", "box-sizing"]) {
      mirror.style.setProperty(property, computed.getPropertyValue(property));
    }
    mirror.style.width = `${input.clientWidth}px`;
    mirror.textContent = "";
    const lineHeight = parseFloat(computed.lineHeight) || parseFloat(computed.fontSize) * 1.35;
    const marker = document.createElement("span");
    marker.className = "lk-title-caret-mark";
    marker.style.height = `${lineHeight}px`;
    const position = input.selectionStart;
    mirror.append(document.createTextNode(input.value.slice(0, position)), marker, document.createTextNode(input.value.slice(position)));
    const mirrorRect = mirror.getBoundingClientRect(), markerRect = marker.getBoundingClientRect();
    const height = Math.max(14, parseFloat(computed.fontSize) * 1.08);
    setCaret({ left: markerRect.left - mirrorRect.left, top: markerRect.top - mirrorRect.top + (lineHeight - height) / 2, height });
  }, [composing, disabled]);

  useLayoutEffect(() => { sync(); }, [sync, value]);
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    const observer = new ResizeObserver(() => sync());
    observer.observe(input);
    void document.fonts?.ready.then(() => sync());
    return () => observer.disconnect();
  }, [sync]);

  return <>
    <textarea ref={inputRef} className="lk-title" rows={1} value={value} placeholder="无标题" maxLength={200} disabled={disabled} aria-label="文章标题"
      autoFocus={autoFocus} data-composing={composing || undefined}
      onChange={event => onChange(event.target.value.replace(/\n/g, " "))}
      onKeyDown={onKeyDown}
      onSelect={sync} onKeyUp={sync} onMouseUp={sync} onFocus={sync} onBlur={() => setCaret(null)}
      onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)} />
    <div ref={mirrorRef} className="lk-title-mirror" aria-hidden="true" />
    {caret && <span key={`${value}-${caret.left}-${caret.top}`} className="lk-title-caret" aria-hidden="true" style={{ transform: `translate(${caret.left}px, ${caret.top}px)`, height: caret.height }} />}
  </>;
}
