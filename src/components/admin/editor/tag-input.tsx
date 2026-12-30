"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { matchTerm, nameDistance, type Term } from "@/lib/taxonomy";
import { sameKey } from "@/lib/slug";
import { Icon } from "../../icon";

/* A compact tag picker with a dedicated field below the selected tags.
   - Enter, Tab or a comma (either width) confirms; Enter while an input method is still composing
     only commits the characters.
   - An empty field's Backspace selects the last tag first, a second one removes it; ← → move between
     tags, Delete removes the selected one.
   - Suggestions under the field: before typing, tags the text mentions and tags often used together
     (else the most used); while typing, matches by name, address and pinyin. A name that is really
     the same as an existing tag picks that tag; only a new name offers "创建 #…".
   - "还能加 N 个" from 17; at 20 the field goes away. */

const MAX_TAGS = 20;
type Suggestion = { kind: "tag"; tag: Term; near?: boolean } | { kind: "create"; name: string };

function mentioned(tags: Term[], text: string) {
  const haystack = text.toLowerCase();
  return tags.map(tag => {
    const needle = tag.name.toLowerCase();
    if (needle.length < 2) return { tag, hits: 0 };
    let hits = 0, at = haystack.indexOf(needle);
    while (at >= 0 && hits < 50) { hits++; at = haystack.indexOf(needle, at + needle.length); }
    return { tag, hits };
  }).filter(item => item.hits > 0).sort((a, b) => b.hits - a.hits || b.tag.count - a.tag.count).map(item => item.tag);
}

export function TagInput({ tags, selected, onChange, onCreate, together, text, disabled, onLeave }: {
  /** Live tags. */
  tags: Term[];
  selected: string[];
  onChange: (ids: string[]) => void;
  onCreate: (name: string) => Promise<string | null>;
  /** For "常一起用": how often each other tag appears with each chosen one (from the article list). */
  together: (chosen: string[]) => Term[];
  /** Title and body, for "正文提到". */
  text: string;
  disabled?: boolean;
  /** Tab with nothing typed moves to the writing area; Escape closes the popover. */
  onLeave?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [marked, setMarked] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const byId = useMemo(() => new Map(tags.map(tag => [tag.id, tag])), [tags]);
  const chosen = selected.map(id => byId.get(id)).filter((tag): tag is Term => !!tag).sort((a, b) => a.slug.localeCompare(b.slug));
  const free = tags.filter(tag => !selected.includes(tag.id));
  const full = selected.length >= MAX_TAGS;
  const typed = query.replace(/^[#＃]+/, "").trim();

  const groups = useMemo((): { label: string; items: Suggestion[] }[] => {
    if (!typed) {
      const fromText = mentioned(free, text).slice(0, 5);
      const often = together(selected).filter(tag => !selected.includes(tag.id) && !fromText.includes(tag)).slice(0, 5);
      const result: { label: string; items: Suggestion[] }[] = [];
      if (fromText.length) result.push({ label: "正文提到", items: fromText.map(tag => ({ kind: "tag", tag })) });
      if (often.length) result.push({ label: "常一起用", items: often.map(tag => ({ kind: "tag", tag })) });
      if (!result.length) result.push({ label: "常用", items: [...free].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 8).map(tag => ({ kind: "tag", tag })) });
      return result;
    }
    const probe = { name: typed, key: sameKey(typed), pinyin: "" };
    const same = tags.find(tag => tag.key === probe.key);
    const matches = free.map(tag => ({ tag, score: matchTerm(tag, typed), near: !!nameDistance(probe, tag) }))
      .filter(item => item.score > 0 || item.near || item.tag === same)
      .sort((a, b) => Number(b.tag === same) - Number(a.tag === same) || b.score - a.score || b.tag.count - a.tag.count || a.tag.name.localeCompare(b.tag.name))
      .slice(0, 8);
    const items: Suggestion[] = matches.map(item => ({ kind: "tag", tag: item.tag, near: item.near && item.tag !== same && item.score === 0 }));
    // Really the same as an existing tag: no "create"; Enter picks it (or does nothing when chosen).
    if (!same) items.push({ kind: "create", name: typed });
    return [{ label: "", items }];
  }, [typed, free, tags, text, together, selected]);
  const flat = groups.flatMap(group => group.items);
  useEffect(() => {
    if (open) document.getElementById(`lk-tag-option-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [open, active, typed]);

  function add(id: string) {
    if (selected.includes(id) || full) return;
    onChange([...selected, id]);
    setQuery(""); setActive(0); setMarked(null);
  }
  async function confirm(choice: Suggestion | undefined) {
    if (!choice || busy) return;
    if (choice.kind === "tag") { add(choice.tag.id); return; }
    setBusy(true);
    try { const id = await onCreate(choice.name); if (id) add(id); }
    finally { setBusy(false); }
  }
  function remove(id: string) {
    onChange(selected.filter(item => item !== id));
    setMarked(null);
    requestAnimationFrame(() => field.current?.focus());
  }

  function keys(event: React.KeyboardEvent<HTMLInputElement>) {
    // An input method is still composing: Enter (and the rest) belong to it.
    if (busy || composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
    const value = event.currentTarget.value;
    if (event.key === "Enter" || (event.key === "Tab" && typed) || ((event.key === "," || event.key === "，") && typed)) {
      if (event.key === "Enter" && !typed && !open) return;
      event.preventDefault();
      void confirm(flat[active] ?? (typed ? { kind: "create", name: typed } : undefined));
      return;
    }
    if (event.key === "Tab" && !typed && !event.shiftKey && onLeave) { event.preventDefault(); setOpen(false); onLeave(); return; }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!open) { setOpen(true); return; }
      event.preventDefault();
      setActive(index => (index + (event.key === "ArrowDown" ? 1 : -1) + flat.length) % Math.max(1, flat.length));
      return;
    }
    if (event.key === "Escape") return;
    if (!value && chosen.length) {
      if (event.key === "Backspace") {
        event.preventDefault();
        if (marked === null) setMarked(chosen.length - 1); else remove(chosen[marked].id);
        return;
      }
      if (event.key === "ArrowLeft") { event.preventDefault(); setMarked(index => index === null ? chosen.length - 1 : Math.max(0, index - 1)); return; }
      if (event.key === "ArrowRight" && marked !== null) { event.preventDefault(); setMarked(index => index === null || index >= chosen.length - 1 ? null : index + 1); return; }
      if (event.key === "Delete" && marked !== null) { event.preventDefault(); remove(chosen[marked].id); return; }
    }
    if (marked !== null) setMarked(null);
  }

  const left = MAX_TAGS - selected.length;
  return <span className="lk-tags" data-disabled={disabled || undefined} onClick={event => { if (event.target === event.currentTarget) field.current?.focus(); }}>
    {chosen.map((tag, index) => <span key={tag.id} className="lk-tag" data-marked={marked === index || undefined}>
      <span className="lk-tag-hash" aria-hidden="true">#</span>{tag.name}
      {!disabled && <button type="button" className="lk-tag-remove" tabIndex={full ? 0 : -1} aria-label={`去掉标签 ${tag.name}`} onClick={() => remove(tag.id)}><Icon name="close" /></button>}
    </span>)}
    {!full && !disabled && <span className="lk-tag-field">
      <input ref={field} value={query} className="lk-tag-input" aria-label="添加标签" placeholder="搜索或创建标签" autoComplete="off"
        role="combobox" aria-expanded={open && flat.length > 0} aria-controls="lk-tag-suggestions" aria-autocomplete="list" aria-activedescendant={open && flat[active] ? `lk-tag-option-${active}` : undefined}
        onChange={event => { const value = event.target.value; if (!composing.current && /[,，]$/.test(value) && value.replace(/[,，#＃]/g, "").trim()) { setQuery(value.slice(0, -1)); void confirm(flat[active] ?? { kind: "create", name: value.slice(0, -1).replace(/^[#＃]+/, "").trim() }); return; } setQuery(value); setOpen(true); setActive(0); setMarked(null); }}
        onFocus={() => setOpen(true)} onBlur={() => { setOpen(false); setMarked(null); }}
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={keys} readOnly={busy} aria-busy={busy} />
      {open && flat.length > 0 && <span className="lk-tag-suggestions" id="lk-tag-suggestions" role="listbox" aria-label="标签建议" onMouseDown={event => event.preventDefault()}>
        {groups.map((group, groupIndex) => <span key={groupIndex} className="lk-tag-group">
          {group.label && <span className="lk-tag-group-label">{group.label}</span>}
          {group.items.map(item => {
            const index = flat.indexOf(item);
            return <span key={item.kind === "tag" ? item.tag.id : "create"} id={`lk-tag-option-${index}`} role="option" aria-selected={active === index} className="lk-tag-option" data-create={item.kind === "create" || undefined}
              onMouseEnter={() => setActive(index)} onClick={() => void confirm(item)}>
              {item.kind === "tag"
                ? <><span><span className="lk-tag-hash" aria-hidden="true">#</span>{item.tag.name}</span>{item.near && <span className="lk-tag-near">相近</span>}<span className="lk-tag-count">{item.tag.count}</span></>
                : <span>创建 <b>#{item.name}</b></span>}
            </span>;
          })}
        </span>)}
      </span>}
    </span>}
    {left <= 3 && left > 0 && <span className="lk-tag-left">还能加 {left} 个</span>}
  </span>;
}
