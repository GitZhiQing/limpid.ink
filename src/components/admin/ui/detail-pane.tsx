"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "../../icon";

/* The detail pane: in the same page, not layered over it. A list on the left, the item it is showing on the
   right, side by side in the page: nothing slides over the list, nothing dims, nothing locks scrolling.
   It replaces the old right-hand drawer on every page except the article editor, which has its own
   three columns.

   - The open item lives in the address (?item=…), replaced rather than pushed, so a reload or a shared
     link shows the same item and back/forward does not step through every row clicked.
   - Esc closes it and gives focus back to the row it came from; ↑ ↓ step through the list while focus
     is not in a field.
   - Unsaved input inside it asks before it is swapped or closed (`guard`).
   - ≤ 1100px the pane takes the list's place, with "返回" at its top. */

const ITEM = "item";
function readItem() { return typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get(ITEM); }
function writeItem(value: string | null) {
  const params = new URLSearchParams(window.location.search);
  if (value) params.set(ITEM, value); else params.delete(ITEM);
  const query = params.toString();
  window.history.replaceState(window.history.state, "", `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`);
}

export type Selection = {
  /** The open key, such as "media:<id>"; null when nothing is open. */
  open: string | null;
  show: (key: string) => void;
  close: () => void;
  /** A pane with unsaved input registers a check; swapping or closing asks it first. */
  guard: (check: (() => boolean) | null) => void;
  /** Props for a row or card that opens `key`. Clicks on links, buttons and fields inside keep theirs. */
  row: (key: string) => { "data-item": string; "aria-current"?: "true"; onClick: (event: React.MouseEvent<HTMLElement>) => void };
};

/** State for one page's pane. `initial` is the item from the address, read on the server. */
export function useSelection(initial: string | null = null, steps: string[] = []): Selection {
  const [open, setOpen] = useState<string | null>(initial);
  const current = useRef(open);
  const check = useRef<(() => boolean) | null>(null);
  const stepsRef = useRef(steps);
  stepsRef.current = steps;
  const allowed = () => !check.current || check.current();
  const show = useCallback((key: string) => {
    if (current.current === key || (current.current && !allowed())) return;
    check.current = null; current.current = key; writeItem(key); setOpen(key);
  }, []);
  const close = useCallback(() => {
    const was = current.current;
    if (!was || !allowed()) return;
    check.current = null; current.current = null; writeItem(null); setOpen(null);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-item="${CSS.escape(was)}"] [data-item-trigger]`)?.focus());
  }, []);
  const guard = useCallback((next: (() => boolean) | null) => { check.current = next; }, []);
  useEffect(() => {
    const sync = () => { current.current = readItem(); setOpen(current.current); };
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  useEffect(() => {
    if (!open) return;
    const keys = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      if (document.querySelector("[role=dialog][data-state=open], [role=alertdialog], [role=menu]")) return;
      const typing = (event.target as Element | null)?.closest("input, textarea, select, [contenteditable=true]");
      if (event.key === "Escape" && !typing) { event.preventDefault(); close(); return; }
      if (typing || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
      const list = stepsRef.current, index = list.indexOf(current.current ?? "");
      const next = list[index + (event.key === "ArrowDown" ? 1 : -1)];
      if (index < 0 || !next) return;
      event.preventDefault(); show(next);
      requestAnimationFrame(() => document.querySelector(`[data-item="${CSS.escape(next)}"]`)?.scrollIntoView({ block: "nearest" }));
    };
    document.addEventListener("keydown", keys);
    return () => document.removeEventListener("keydown", keys);
  }, [open, close, show]);
  const row = useCallback((key: string) => ({
    "data-item": key,
    "aria-current": open === key ? "true" as const : undefined,
    onClick: (event: React.MouseEvent<HTMLElement>) => {
      if ((event.target as Element).closest("a, button, input, select, textarea, label, summary")) return;
      if (window.getSelection()?.toString()) return;
      show(key);
    }
  }), [open, show]);
  return { open, show, close, guard, row };
}

/** The keyboard and screen-reader entry to a row's pane. */
export function OpenButton({ selection, item, label, children = "详情", className = "lk-nav lk-row-open" }: { selection: Selection; item: string; label: string; children?: React.ReactNode; className?: string }) {
  return <button type="button" className={className} data-item-trigger="" aria-label={label} aria-expanded={selection.open === item} onClick={() => selection.show(item)}>{children}<Icon name="open" /></button>;
}

/** The page: the list, and beside it the pane when something is open. */
export function SplitView({ selection, list, children, label }: { selection: Selection; list: React.ReactNode; children?: React.ReactNode; label?: string }) {
  const open = !!selection.open && !!children;
  return <div className="lk-split" data-open={open || undefined}>
    <div className="lk-split-list">{list}</div>
    {open && <section className="lk-pane" aria-label={label}>
      <div className="lk-pane-bar">
        <button type="button" className="lk-nav lk-pane-back" onClick={selection.close}><Icon name="back" />返回</button>
        <button type="button" className="lk-pane-close" onClick={selection.close} aria-label="关闭" title="关闭（Esc）">×</button>
      </div>
      <div className="lk-pane-body">{children}</div>
    </section>}
  </div>;
}

/** The head of a pane: a small line above, the title, a quiet line under it, and its main actions. */
export function PaneHead({ eyebrow, title, sub, children }: { eyebrow?: React.ReactNode; title: React.ReactNode; sub?: React.ReactNode; children?: React.ReactNode }) {
  return <header className="lk-pane-head">
    {eyebrow && <div className="lk-pane-eyebrow">{eyebrow}</div>}
    <h2>{title}</h2>
    {sub && <p className="lk-pane-sub mono">{sub}</p>}
    {children && <div className="lk-pane-actions">{children}</div>}
  </header>;
}
/** One block inside a pane. */
export function PaneSection({ title, aside, children, label }: { title?: React.ReactNode; aside?: React.ReactNode; children: React.ReactNode; label?: string }) {
  return <section className="lk-pane-section" aria-label={label}>
    {(title || aside) && <h3>{title}{aside && <span>{aside}</span>}</h3>}
    {children}
  </section>;
}
