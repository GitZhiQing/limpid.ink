"use client";

import { useEffect, useRef, useState } from "react";
import { normalizeSlug, slugFromTitle, slugKeepingAll, slugLatinOnly } from "@/lib/slug";
import type { SlugMode } from "@/lib/content";

/* The article's address (plan 5.7), clicked to edit in place. "自动" follows the title until the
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
    if (normalized !== slug || mode !== "manual") onChange(normalized, "manual");
  }
  if (!editing) return <span className="lk-slug" data-error={error ? "" : undefined}>
    <button type="button" className="lk-slug-value mono" disabled={disabled} onClick={() => setEditing(true)} title="点击修改文章网址" aria-label={`文章网址 /posts/${slug}，点击修改`}>/posts/{slug}</button>
    {!published && <span className="lk-slug-mode" title={mode === "auto" ? "跟着标题变" : "改过，不再跟着标题变"}>{mode === "auto" ? "自动" : "手动"}</span>}
    {error && <span className="lk-slug-error" role="alert">{error}</span>}
  </span>;
  return <span className="lk-slug lk-slug-editing">
    <span className="mono lk-slug-prefix" aria-hidden="true">/posts/</span>
    <input ref={field} className="lk-slug-input mono" value={value} aria-label="文章网址" spellCheck={false} autoCapitalize="none" maxLength={100}
      onChange={event => setValue(event.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, "-"))}
      onKeyDown={event => {
        if (event.key === "Enter") { event.preventDefault(); commit(); }
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setValue(slug); setEditing(false); }
      }}
      onBlur={event => { if (!event.currentTarget.parentElement?.contains(event.relatedTarget as Node | null)) commit(); }} />
    {alternatives.map(item => <button key={item.label} type="button" className="lk-slug-alt" onMouseDown={event => event.preventDefault()} onClick={() => { setValue(item.value); field.current?.focus(); }}>
      <span>{item.label}</span><span className="mono">{item.value}</span>
    </button>)}
    {!published && mode === "manual" && <button type="button" className="lk-slug-alt" onMouseDown={event => event.preventDefault()} onClick={() => { setEditing(false); onChange("", "auto"); }}>改回自动</button>}
    {published && originalSlug && normalizeSlug(value) !== originalSlug && <span className="lk-slug-note">旧地址会跳到新地址</span>}
  </span>;
}
