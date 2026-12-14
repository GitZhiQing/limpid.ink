"use client";

import { Icon } from "../icon";

/* One pagination pattern for the admin: "‹ 上一页  2 / 5  下一页 ›", buttons like every other admin
   button with a direction (.lk-nav). The unavailable side keeps its space so the page number does not
   jump between pages. */
export function Pager({ page, pages, go, disabled = false, label = "分页", suffix }: { page: number; pages: number; go: (page: number) => void; disabled?: boolean; label?: string; suffix?: string }) {
  if (pages <= 1 && !suffix) return null;
  return <nav className="pager" aria-label={label}>
    <button className={`lk-nav${page <= 1 ? " pager-gap" : ""}`} disabled={disabled || page <= 1} aria-hidden={page <= 1 || undefined} tabIndex={page <= 1 ? -1 : undefined} onClick={() => go(page - 1)}><Icon name="previous" />上一页</button>
    <span className="pager-status">{page} / {Math.max(pages, 1)}{suffix ? ` · ${suffix}` : ""}</span>
    <button className={`lk-nav${page >= pages ? " pager-gap" : ""}`} disabled={disabled || page >= pages} aria-hidden={page >= pages || undefined} tabIndex={page >= pages ? -1 : undefined} onClick={() => go(page + 1)}>下一页<Icon name="next" /></button>
  </nav>;
}
