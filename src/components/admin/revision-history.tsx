"use client";

import { useEffect, useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api-client";
import { fullDateTime } from "@/lib/date-format";
import type { RevisionData, RevisionSummary, Taxonomy } from "@/lib/content";
import type { DiffPart } from "@/lib/revision-diff";
import { MarkdownPreview } from "./markdown-preview";
import { Icon } from "../icon";

/* Version history: the writing area turns into the history view. The list of versions is
   on the right (number, time, "公开中"); on the left the chosen version as the finished page, or
   what changed between it and the current draft. "恢复为新草稿" takes effect at once, with undo in the
   toast. Esc goes back to writing. */

type Compared = { before: RevisionData; after: RevisionData; parts: DiffPart[] };

export function RevisionHistory({ id, currentRevisionId, publishedRevisionId, taxonomy, busy, restore, close }: {
  id: string; currentRevisionId: string; publishedRevisionId: string | null; taxonomy: Taxonomy; busy: boolean;
  restore: (revision: RevisionSummary) => void; close: () => void;
}) {
  const versions = useInfiniteQuery({
    queryKey: ["revisions", id],
    initialPageParam: null as number | null,
    queryFn: ({ pageParam }) => apiRequest<{ items: RevisionSummary[]; nextBefore: number | null }>(`/api/admin/posts/${id}/revisions${pageParam ? `?before=${pageParam}` : ""}`),
    getNextPageParam: result => result.nextBefore ?? undefined
  });
  const items = versions.data?.pages.flatMap(page => page.items) ?? [];
  const [chosen, setChosen] = useState<string | null>(null);
  const [view, setView] = useState<"page" | "changes">("page");
  const selected = items.find(item => item.id === chosen) ?? items.find(item => item.id !== currentRevisionId) ?? items[0];
  const compared = useQuery({
    queryKey: ["revision-diff", id, selected?.id, currentRevisionId],
    queryFn: () => apiRequest<Compared>(`/api/admin/posts/${id}/compare?from=${selected!.id}&to=${currentRevisionId}`),
    enabled: !!selected
  });
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("[role=dialog][data-state=open], [role=menu]")) return;
      event.preventDefault(); close();
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, [close]);
  const version = compared.data?.before;
  const changed = compared.data?.parts.filter(part => part.kind !== "equal").length ?? 0;

  return <section className="lk-history" aria-label="版本历史">
    <div className="lk-history-page">
      <div className="lk-history-head">
        <div className="lk-segments" role="group" aria-label="显示">
          <button type="button" aria-pressed={view === "page"} onClick={() => setView("page")}>成品</button>
          <button type="button" aria-pressed={view === "changes"} onClick={() => setView("changes")}>和当前草稿比{compared.data && <span>{changed}</span>}</button>
        </div>
        {selected && <button type="button" className="btn btn-secondary btn-sm" disabled={busy || selected.id === currentRevisionId} onClick={() => restore(selected)} aria-label={`恢复第 ${selected.number} 版为新草稿`}>恢复为新草稿</button>}
      </div>
      {compared.error && <p className="error" role="alert">{compared.error.message}</p>}
      {!version && compared.isPending && <p className="lk-history-loading" role="status">正在读取版本…</p>}
      {version && view === "page" && (version.markdown.trim() || version.title.trim()
        ? <div className="lk-history-preview"><MarkdownPreview draft={version} taxonomy={taxonomy} composing={false} publishedAt={version.publishedAt} enabled /></div>
        : <p className="lk-history-loading">这一版还是空的（新建文章时的第一版）。</p>)}
      {version && view === "changes" && (changed
        ? <pre className="diff-source" aria-label="与当前草稿的差异">{compared.data!.parts.map((part, index) => <span key={index} data-kind={part.kind}>{part.kind === "removed" ? "− " : part.kind === "added" ? "+ " : "  "}{part.text}{"\n"}</span>)}</pre>
        : <p className="lk-history-loading">正文和当前草稿相同。</p>)}
    </div>
    <aside className="lk-history-list" aria-label="版本列表">
      <div className="lk-history-list-head"><h2>版本历史</h2><button type="button" className="lk-icon-button" onClick={close} aria-label="回到编辑" title="回到编辑（Esc）"><Icon name="close" /></button></div>
      {versions.error && <p className="error" role="alert">{versions.error.message}</p>}
      <ol>{items.map(item => <li key={item.id}>
        <button type="button" className="lk-history-item" aria-current={item.id === selected?.id ? "true" : undefined} onClick={() => setChosen(item.id)}>
          <span className="lk-history-number">第 {item.number} 版</span>
          <time className="lk-history-time" dateTime={item.createdAt}>{fullDateTime(item.createdAt)}</time>
          <span className="lk-history-flags">{item.id === currentRevisionId && <span>当前草稿</span>}{(item.published || item.id === publishedRevisionId) && <span className="lk-status" data-status="published">公开中</span>}</span>
        </button>
      </li>)}</ol>
      {versions.hasNextPage && <button type="button" className="lk-quiet-button" onClick={() => void versions.fetchNextPage()} disabled={versions.isFetchingNextPage}>{versions.isFetchingNextPage ? "正在读取…" : "更早的版本"}</button>}
    </aside>
  </section>;
}
