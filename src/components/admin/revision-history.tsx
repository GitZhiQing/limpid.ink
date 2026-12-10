"use client";

import { useState } from "react";
import { RevisionDiff } from "./revision-diff";
import { useInfiniteQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api-client";
import type { RevisionSummary } from "@/lib/content";

export function RevisionHistory({ id, currentRevisionId, busy, restore }: { id: string; currentRevisionId: string; busy: boolean; restore: (revision: RevisionSummary) => void }) {
  const [from, setFrom] = useState<string | null>(null);
  const query = useInfiniteQuery({
    queryKey: ["revisions", id],
    initialPageParam: null as number | null,
    queryFn: ({ pageParam }) => apiRequest<{ items: RevisionSummary[]; nextBefore: number | null }>(`/api/admin/posts/${id}/revisions${pageParam ? `?before=${pageParam}` : ""}`),
    getNextPageParam: result => result.nextBefore ?? undefined
  });
  return <section className="revision-history" id="revision-history" aria-label="版本历史"><div className="revision-heading"><h2>版本历史</h2><span>恢复为草稿，不直接发布</span></div>
    {query.error && <p className="error" role="alert">{query.error.message}</p>}
    {query.isPending && <p role="status">正在读取版本…</p>}
    <ol>{query.data?.pages.flatMap(page => page.items).map(item => <li key={item.id}><span className="mono">第 {item.number} 版</span><span>{item.title || "未命名草稿"}{item.published && " · 当前公开版"}</span><div className="revision-actions"><button className="btn-row" disabled={busy || item.id === currentRevisionId} onClick={() => setFrom(item.id)} aria-label={`比较第 ${item.number} 版与当前草稿`}>比较</button><button className="btn-row" disabled={busy} onClick={() => restore(item)} aria-label={`恢复第 ${item.number} 版为草稿`}>恢复为草稿</button></div></li>)}</ol>
    {from && <RevisionDiff id={id} from={from} to={currentRevisionId} close={() => setFrom(null)} />}
    {query.hasNextPage && <p><button className="text-button" onClick={() => query.fetchNextPage()} disabled={query.isFetchingNextPage}>{query.isFetchingNextPage ? "正在读取…" : "加载更早版本"}</button></p>}
  </section>;
}
