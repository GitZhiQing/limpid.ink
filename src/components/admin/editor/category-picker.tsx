"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import * as RadixPopover from "@radix-ui/react-popover";
import { matchTerm, type Category } from "@/lib/taxonomy";
import { slugFromTitle } from "@/lib/slug";

/* Choosing the category (plan 5.5): every category listed in the owner's order, one click picks and
   closes. Digits 1–9 pick by position, 0 is "不分类", ↑ ↓ Enter work too. A filter appears only when
   there are more than nine. "新建分类…" turns into a name field with the address it will get. */

export function CategoryPicker({ categories, value, onChange, onCreate, disabled, trigger }: {
  categories: Category[]; value: string | null; onChange: (id: string | null) => void;
  onCreate: (name: string, slug: string) => Promise<string | null>;
  disabled?: boolean; trigger: React.ReactElement;
}) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [active, setActive] = useState(0);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const shown = useMemo(() => {
    const items = filter.trim() ? categories.filter(item => matchTerm(item, filter) > 0).sort((a, b) => matchTerm(b, filter) - matchTerm(a, filter)) : categories;
    return [...items.map(item => ({ id: item.id as string | null, label: item.name, count: item.count })), { id: null, label: "不分类", count: undefined }];
  }, [categories, filter]);
  useEffect(() => {
    if (!open) { setFilter(""); setCreating(false); setName(""); setSlug(null); setError(""); return; }
    setActive(Math.max(0, shown.findIndex(item => item.id === value)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  function pick(id: string | null) { onChange(id); setOpen(false); }
  function keys(event: React.KeyboardEvent) {
    if (creating) return;
    const typing = (event.target as Element).tagName === "INPUT";
    if (!typing && /^[0-9]$/.test(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      if (event.key === "0") pick(null); else { const item = categories[Number(event.key) - 1]; if (item) pick(item.id); }
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setActive(index => (index + (event.key === "ArrowDown" ? 1 : -1) + shown.length + 1) % (shown.length + 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (active === shown.length) { setCreating(true); return; }
      const item = shown[active]; if (item) pick(item.id);
    }
  }
  async function create() {
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true); setError("");
    try { const id = await onCreate(trimmed, slug ?? ""); if (id) pick(id); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "没能新建分类。"); }
    finally { setBusy(false); }
  }
  const suggested = slugFromTitle(name) || "";
  return <RadixPopover.Root open={open} onOpenChange={next => !disabled && setOpen(next)}>
    <RadixPopover.Trigger asChild>{trigger}</RadixPopover.Trigger>
    <RadixPopover.Portal>
      <RadixPopover.Content className="lk-pop lk-category-pop" align="start" sideOffset={6} collisionPadding={12} aria-label="选择分类" onKeyDown={keys}
        onOpenAutoFocus={event => { event.preventDefault(); (list.current?.querySelector<HTMLElement>("input, [data-active=true]") ?? list.current)?.focus(); }}>
        <div ref={list} tabIndex={-1} className="lk-category-list" role="listbox" aria-label="分类">
          {categories.length > 9 && <input className="lk-pop-filter" value={filter} placeholder="筛选分类" aria-label="筛选分类" onChange={event => { setFilter(event.target.value); setActive(0); }} />}
          {shown.map((item, index) => {
            const digit = item.id === null ? "0" : !filter && index < 9 ? String(index + 1) : "";
            return <button key={item.id ?? "none"} type="button" role="option" aria-selected={item.id === value} data-active={active === index || undefined} className="lk-category-option" data-none={item.id === null || undefined}
              onMouseEnter={() => setActive(index)} onClick={() => pick(item.id)}>
              <span className="lk-category-check" aria-hidden="true">{item.id === value ? "✓" : ""}</span>
              <span className="lk-category-name">{item.label}</span>
              {item.count !== undefined && <span className="lk-category-count">{item.count}</span>}
              {digit && <kbd className="lk-category-digit" aria-hidden="true">{digit}</kbd>}
            </button>;
          })}
          {!creating
            ? <button type="button" className="lk-category-option lk-category-new" data-active={active === shown.length || undefined} onMouseEnter={() => setActive(shown.length)} onClick={() => setCreating(true)}>新建分类…</button>
            : <form className="lk-category-create" onSubmit={event => { event.preventDefault(); void create(); }}>
              <input autoFocus value={name} placeholder="分类名称" aria-label="新分类名称" maxLength={40} onChange={event => { setName(event.target.value); setError(""); }}
                onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setCreating(false); } }} />
              <label className="lk-category-slug"><span>/archive?category=</span><input className="mono" value={slug ?? suggested} placeholder="网址名" aria-label="新分类的网址名" spellCheck={false} autoCapitalize="none" onChange={event => setSlug(event.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, "-"))} /></label>
              {error && <p className="lk-pop-error" role="alert">{error}</p>}
              <div className="lk-category-create-actions"><span>Enter 创建并选中</span><button type="submit" className="lk-quiet-button" disabled={!name.trim() || busy}>{busy ? "创建中…" : "创建"}</button></div>
            </form>}
        </div>
      </RadixPopover.Content>
    </RadixPopover.Portal>
  </RadixPopover.Root>;
}
