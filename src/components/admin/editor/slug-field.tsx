"use client";

import { useEffect, useRef, useState } from "react";
import { normalizeSlug, slugFromTitle, slugKeepingAll, slugLatinOnly } from "@/lib/slug";
import type { SlugMode } from "@/lib/content";
import { Icon } from "../../icon";

/* The article's address, clicked to edit in place. "自动" follows the title until the
   article is first published; anything typed makes it "手动"; clearing it goes back to automatic.
   While editing, a few alternatives sit beside the field: the suggestion, the one keeping function
   words, and Latin-only (when the title has enough Latin letters). */

export function SlugField({ slug, mode, title, published, originalSlug, error, disabled, onChange }: {
  slug: string; mode: SlugMode; title: string; published: boolean;
  /** The public address, once published: changing it leaves a redirect from here. */
  originalSlug: string | null;
  /** The server's message when the typed address is taken. */
  error?: string;
  disabled?: boolean;
  /** A typed address ("" means back to automatic), with the mode it implies. */
  onChange: (slug: string, mode: SlugMode) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(slug);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { if (!editing) setValue(slug); }, [slug, editing]);
  useEffect(() => { if (editing) field.current?.select(); }, [editing]);
  const alternatives = [
    { label: "推荐", value: slugFromTitle(title) },
    { label: "保留虚词", value: slugKeepingAll(title) },
    { label: "只用英文", value: slugLatinOnly(title) }
  ].filter((item, index, list) => item.value && item.value !== value && list.findIndex(other => other.value === item.value) === index);
  function commit(next = value) {
    const normalized = normalizeSlug(next);
    setEditing(false);
    if (!normalized) { if (!published) onChange("", "auto"); return; }
    if (normalized !== slug) onChange(normalized, "manual");
  }
  return <div className="lk-slug" data-error={error ? "" : undefined}>
    <div className="lk-slug-label"><strong>文章网址</strong>
      {!published && <span className="lk-slug-mode" title={mode === "auto" ? "跟着标题变" : "改过，不再跟着标题变"}>{mode === "auto" ? "自动" : "手动"}</span>}
    </div>
    {!editing ? <button type="button" className="lk-slug-value" disabled={disabled} onClick={() => setEditing(true)} title={`/posts/${slug}，点击修改`} aria-label={`文章网址 /posts/${slug}，点击修改`}>
      <span className="lk-slug-prefix">/posts/</span><span className="lk-slug-text">{slug}</span><Icon name="pencil" />
    </button> : <>
      <div className="lk-slug-editing">
        <span className="lk-slug-prefix" aria-hidden="true">/posts/</span>
        <input ref={field} className="lk-slug-input" value={value} aria-label="文章网址" spellCheck={false} autoCapitalize="none" maxLength={100} disabled={disabled} aria-invalid={!!error}
          onChange={event => setValue(event.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, "-"))}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === "Enter") { event.preventDefault(); commit(); }
            if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setValue(slug); setEditing(false); }
          }}
          onBlur={event => { if (!event.currentTarget.closest(".lk-slug")?.contains(event.relatedTarget as Node | null)) commit(); }} />
        <button type="button" className="lk-slug-apply" disabled={disabled} onMouseDown={event => event.preventDefault()} onClick={() => commit()}>确定</button>
      </div>
      {alternatives.map(item => <button key={item.label} type="button" className="lk-slug-alt" onMouseDown={event => event.preventDefault()} onClick={() => { setValue(item.value); field.current?.focus(); }}>
        <span>{item.label}</span><span className="mono" title={item.value}>{item.value}</span>
      </button>)}
    </>}
    {error && <span className="lk-slug-error" role="alert">{error}</span>}
    {!published && (mode === "manual" ? <button type="button" className="lk-slug-auto" onMouseDown={event => event.preventDefault()} onClick={() => { setEditing(false); onChange("", "auto"); }}>改回自动</button> : <span className="lk-slug-note">首次发布前，网址随标题更新。</span>)}
    {published && originalSlug && normalizeSlug(editing ? value : slug) !== originalSlug && <span className="lk-slug-note">更新公开版后，旧网址会跳转到新网址。</span>}
  </div>;
}
