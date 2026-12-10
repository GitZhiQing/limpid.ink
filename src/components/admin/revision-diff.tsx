"use client";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api-client";
import type { DiffPart } from "@/lib/revision-diff";
import type { RevisionData } from "@/lib/content";
export function RevisionDiff({ id, from, to, close }: { id: string; from: string; to: string; close: () => void }) {
  const query = useQuery({ queryKey: ["revision-diff", id, from, to], queryFn: () => apiRequest<{ before: RevisionData; after: RevisionData; parts: DiffPart[] }>(`/api/admin/posts/${id}/compare?from=${from}&to=${to}`) });
  return <section className="revision-diff" aria-label="版本差异"><div className="revision-heading"><h2>版本差异</h2><button className="text-button quiet" onClick={close}>关闭差异</button></div>{query.data && <><p>第 {query.data.before.number} 版 → 第 {query.data.after.number} 版</p><details className="disclosure"><summary>属性变化</summary><pre>{JSON.stringify({ before: { ...query.data.before, markdown: undefined }, after: { ...query.data.after, markdown: undefined } }, null, 2)}</pre></details><pre className="diff-source">{query.data.parts.map((part, index) => <span key={index} data-kind={part.kind}>{part.kind === "removed" ? "− " : part.kind === "added" ? "+ " : "  "}{part.text}{"\n"}</span>)}</pre></>}{query.error && <p className="error" role="alert">{query.error.message}</p>}{query.isPending && <p role="status">正在读取版本差异…</p>}</section>;
}
