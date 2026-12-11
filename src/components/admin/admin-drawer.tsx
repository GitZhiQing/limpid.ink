"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

/* The admin drawer (spec: docs/technical-and-admin.md, "抽屉").
   - Opens beside the list for the item a row stands for, or for a page tool ("导入与导出", "前台预览").
   - Not a dialog: nothing behind it dims or locks, and only one is open at a time; opening another
     item swaps its contents.
   - ≥1280px it pushes the list narrower; narrower windows lay it over the list; ≤900px it fills the screen.
   - Esc closes it; ↑ ↓ step to the previous or next row while focus is not in a field.
   - The open item lives in the address (?item=…), replaced rather than pushed.
   - Unsaved input inside it asks before it is swapped or closed. */

export type DrawerKey = string;
type Guard = () => boolean;
type DrawerState = {
  /** The open key, such as "post:<id>" or "transfer"; null when closed. */
  open: DrawerKey | null;
  show: (key: DrawerKey, trigger?: HTMLElement | null) => void;
  close: () => void;
  /** A drawer with unsaved input registers a check; swapping or closing asks it first. */
  guard: (check: Guard | null) => void;
};
const DrawerContext = createContext<DrawerState | null>(null);
export function useDrawer() {
  const value = useContext(DrawerContext);
  if (!value) throw new Error("useDrawer must be used inside DrawerProvider");
  return value;
}

const ITEM = "item";
function readItem() { return typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get(ITEM); }
function writeItem(value: DrawerKey | null) {
  const params = new URLSearchParams(window.location.search);
  if (value) params.set(ITEM, value); else params.delete(ITEM);
  const query = params.toString();
  // replaceState: switching items must not stack up history entries (Next integrates it with its router).
  window.history.replaceState(window.history.state, "", `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`);
}

/** Wraps a page that has a drawer. `initial` is the item from the address, read on the server. */
export function DrawerProvider({ initial = null, children }: { initial?: DrawerKey | null; children: React.ReactNode }) {
  const [open, setOpen] = useState<DrawerKey | null>(initial);
  // The current key, read by the callbacks without re-creating them. Side effects (address, questions)
  // run in the callbacks, never inside a state updater.
  const current = useRef<DrawerKey | null>(initial);
  const check = useRef<Guard | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const allowed = () => !check.current || check.current();
  const show = useCallback((key: DrawerKey, from?: HTMLElement | null) => {
    if (current.current === key) return;
    if (current.current && !allowed()) return;
    if (!current.current) trigger.current = from ?? (document.activeElement as HTMLElement | null);
    check.current = null;
    current.current = key; writeItem(key); setOpen(key);
  }, []);
  const close = useCallback(() => {
    const was = current.current;
    if (!was || !allowed()) return;
    check.current = null;
    current.current = null; writeItem(null); setOpen(null);
    // Focus goes back to the button of the row now shown in the drawer, else to whatever opened it.
    const back = document.querySelector<HTMLElement>(`[data-drawer-key="${CSS.escape(was)}"] [data-drawer-trigger]`) ?? trigger.current;
    trigger.current = null;
    requestAnimationFrame(() => { if (back?.isConnected) back.focus({ preventScroll: false }); });
  }, []);
  const guard = useCallback((next: Guard | null) => { check.current = next; }, []);
  // Back/forward or a link to the same page with a different ?item= keeps the drawer in step.
  useEffect(() => {
    const sync = () => { current.current = readItem(); setOpen(current.current); };
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  const value = useMemo(() => ({ open, show, close, guard }), [open, show, close, guard]);
  return <DrawerContext.Provider value={value}>{children}</DrawerContext.Provider>;
}

/** Props for a table row or card that opens the drawer. A click anywhere on it is a mouse shortcut; the
 *  keyboard and screen-reader entry is the row's own button (`DrawerButton`), so rows are not focus stops.
 *  Links and buttons inside the row keep their own behaviour. */
export function useDrawerRow() {
  const { open, show } = useDrawer();
  return (key: DrawerKey) => ({
    "data-drawer-key": key,
    "aria-current": open === key ? ("true" as const) : undefined,
    onClick: (event: React.MouseEvent<HTMLElement>) => {
      if ((event.target as Element).closest("a, button, input, select, textarea, label, summary")) return;
      // Selecting text in a row is not a click on it.
      if (window.getSelection()?.toString()) return;
      show(key, event.currentTarget.querySelector<HTMLElement>("[data-drawer-trigger]"));
    }
  });
}

/** The keyboard entry to a row's drawer, at the end of the row. */
export function DrawerButton({ drawerKey, label, children = <>详情<span aria-hidden="true"> ›</span></>, className = "btn-row row-details" }: { drawerKey: DrawerKey; label: string; children?: React.ReactNode; className?: string }) {
  const { open, show } = useDrawer();
  return <button type="button" className={className} data-drawer-trigger="" aria-label={label} aria-expanded={open === drawerKey} onClick={event => show(drawerKey, event.currentTarget)}>{children}</button>;
}

/** The panel itself. `kind` names it for screen readers and the small heading; `steps` enables ↑ ↓. */
export function Drawer({ kind, label, steps, footer, children }: { kind: string; label: string; steps?: DrawerKey[]; footer?: React.ReactNode; children: React.ReactNode }) {
  const { open, show, close } = useDrawer();
  const panel = useRef<HTMLElement>(null);
  const opened = useRef<DrawerKey | null>(null);
  const index = open && steps ? steps.indexOf(open) : -1;
  const step = useCallback((delta: number) => {
    if (!steps || index < 0) return;
    const next = steps[index + delta];
    if (!next) return;
    show(next);
    requestAnimationFrame(() => document.querySelector(`[data-drawer-key="${CSS.escape(next)}"]`)?.scrollIntoView({ block: "nearest" }));
  }, [steps, index, show]);
  // Focus moves into the drawer when it opens (not when it only swaps items, so ↑ ↓ keep working).
  useEffect(() => {
    if (!open) { opened.current = null; return; }
    if (!opened.current) requestAnimationFrame(() => panel.current?.focus({ preventScroll: true }));
    opened.current = open;
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const keys = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      // A dialog (confirmation, image picker) above the drawer handles its own keys.
      if (document.querySelector("[role=dialog][data-state=open], [role=alertdialog]")) return;
      const typing = (event.target as Element | null)?.closest("input, textarea, select, [contenteditable=true], [role=menu]");
      if (event.key === "Escape") { event.preventDefault(); close(); }
      else if (!typing && steps && (event.key === "ArrowDown" || event.key === "ArrowUp")) { event.preventDefault(); step(event.key === "ArrowDown" ? 1 : -1); }
    };
    document.addEventListener("keydown", keys);
    return () => document.removeEventListener("keydown", keys);
  }, [open, steps, step, close]);
  if (!open) return null;
  // Fixed to the window's right edge; while it is open the admin content leaves room for it on wide
  // windows (see .admin-content:has(.admin-drawer-panel) in admin.css).
  return <aside ref={panel} className="admin-drawer-panel" tabIndex={-1} aria-label={label} data-drawer-kind={kind}>
    <div className="drawer-bar">
      <span className="drawer-kind">{kind}</span>
      {steps && <>
        <button type="button" className="drawer-icon" onClick={() => step(-1)} disabled={index <= 0} aria-label="上一项" title="上一项（↑）"><Chevron up /></button>
        <button type="button" className="drawer-icon" onClick={() => step(1)} disabled={index < 0 || index >= steps.length - 1} aria-label="下一项" title="下一项（↓）"><Chevron /></button>
        <span className="drawer-divider" aria-hidden="true" />
      </>}
      <button type="button" className="drawer-icon" onClick={close} aria-label="关闭" title="关闭（Esc）"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg></button>
    </div>
    <div className="drawer-scroll">{children}</div>
    {footer && <div className="drawer-footer">{footer}</div>}
  </aside>;
}
function Chevron({ up = false }: { up?: boolean }) {
  return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={up ? "M4 10l4-4 4 4" : "M4 6l4 4 4-4"} /></svg>;
}

/** The head of a drawer: a small line above, the title, a mono line under it, and its main actions. */
export function DrawerHead({ eyebrow, title, sub, children }: { eyebrow?: React.ReactNode; title: React.ReactNode; sub?: React.ReactNode; children?: React.ReactNode }) {
  return <header className="drawer-head">
    {eyebrow && <div className="drawer-eyebrow">{eyebrow}</div>}
    <h2>{title}</h2>
    {sub && <p className="drawer-sub mono">{sub}</p>}
    {children && <div className="drawer-actions">{children}</div>}
  </header>;
}
/** One titled block inside a drawer. */
export function DrawerSection({ title, aside, children, label }: { title?: React.ReactNode; aside?: React.ReactNode; children: React.ReactNode; label?: string }) {
  return <section className="drawer-section" aria-label={label}>
    {(title || aside) && <h3>{title}{aside && <span>{aside}</span>}</h3>}
    {children}
  </section>;
}
