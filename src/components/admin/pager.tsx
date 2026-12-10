"use client";

/* One pagination pattern for the admin: "← 上一页  2 / 5  下一页 →". The unavailable side keeps its
   space so the page number does not jump between pages. */
export function Pager({ page, pages, go, disabled = false, label = "分页", suffix }: { page: number; pages: number; go: (page: number) => void; disabled?: boolean; label?: string; suffix?: string }) {
  if (pages <= 1 && !suffix) return null;
  return <nav className="pager" aria-label={label}>
    <button className={`text-button arrow-link${page <= 1 ? " pager-gap" : ""}`} disabled={disabled || page <= 1} aria-hidden={page <= 1 || undefined} tabIndex={page <= 1 ? -1 : undefined} onClick={() => go(page - 1)}><span className="arrow-link-label"><span aria-hidden="true">←</span> 上一页</span></button>
    <span className="pager-status">{page} / {Math.max(pages, 1)}{suffix ? ` · ${suffix}` : ""}</span>
    <button className={`text-button arrow-link${page >= pages ? " pager-gap" : ""}`} disabled={disabled || page >= pages} aria-hidden={page >= pages || undefined} tabIndex={page >= pages ? -1 : undefined} onClick={() => go(page + 1)}><span className="arrow-link-label">下一页 <span aria-hidden="true">→</span></span></button>
  </nav>;
}
