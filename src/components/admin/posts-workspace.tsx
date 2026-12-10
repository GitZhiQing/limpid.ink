"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { apiRequest } from "@/lib/api-client";
import { ContentTransfer } from "./content-transfer";
import type { ArticleData, ArticleListItem } from "@/lib/content";

export const statusLabels = { draft: "草稿", published: "已发布", changed: "已发布且有修改", withdrawn: "撤回" } as const;
// Recent saves show the time of day; older ones only the date.
function dateTime(value: string) {
  const date = new Date(value);
  const day = (input: Date) => new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(input).replaceAll("/", ".");
  if (day(date) === day(new Date())) return `今天 ${new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", hour12: false }).format(date)}`;
  return day(date);
}
const titleOf = (item: { title: string }) => item.title || "未命名草稿";

export function PostsWorkspace({ initial }: { initial: ArticleListItem[] }) {
  const router = useRouter();
  const client = useQueryClient();
  const params = useSearchParams();
  const [recycled, setRecycled] = useState(params.get("view") === "recycled");
  const [keyword, setKeyword] = useState("");
  const [status, setStatus] = useState("all");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState<ArticleListItem | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const [transferOpen, setTransferOpen] = useState(false);
  const transferButton = useRef<HTMLButtonElement | null>(null);
  const scope = recycled ? "recycled" : status;
  const query = useQuery({ queryKey: ["admin-posts", keyword, scope], queryFn: () => apiRequest<{ items: ArticleListItem[] }>(`/api/admin/posts?q=${encodeURIComponent(keyword)}&status=${scope}`), initialData: keyword === "" && scope === "all" ? { items: initial } : undefined });
  const create = useMutation({ mutationFn: () => apiRequest<ArticleData>("/api/admin/posts", { method: "POST", body: "{}" }) });
  const recycle = useMutation({ mutationFn: (item: ArticleListItem) => apiRequest<ArticleData>(`/api/admin/posts/${item.id}/recycle`, { method: "POST", body: JSON.stringify({ expectedVersion: item.version }) }) });
  const recover = useMutation({ mutationFn: (item: ArticleListItem) => apiRequest<ArticleData>(`/api/admin/posts/${item.id}/recycle/restore`, { method: "POST", body: JSON.stringify({ expectedVersion: item.version }) }) });
  async function newArticle() {
    setError("");
    try { const article = await create.mutateAsync(); router.push(`/admin/posts/${article.id}/edit`); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "创建失败。"); }
  }
  async function refresh() { await client.invalidateQueries({ queryKey: ["admin-posts"] }); router.refresh(); }
  async function confirmRecycle() {
    if (!pending) return;
    setError("");
    // The notice appears only once the list has refreshed, so it never contradicts what is on screen.
    try { await recycle.mutateAsync(pending); setPending(null); await refresh(); setNotice(`《${titleOf(pending)}》已移到回收站。`); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "未能移到回收站。"); setPending(null); }
  }
  async function restore(item: ArticleListItem) {
    setError(""); setNotice("");
    try { await recover.mutateAsync(item); await refresh(); setNotice(`《${titleOf(item)}》已恢复到文章列表。`); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "恢复失败。"); }
  }
  function switchView(next: boolean) {
    setRecycled(next); setNotice(""); setError("");
    router.replace(next ? "/admin/posts?view=recycled" : "/admin/posts", { scroll: false });
  }
  const counts = initial.reduce((total, item) => ({ ...total, [item.status]: (total[item.status] ?? 0) + 1 }), {} as Record<string, number>);
  const summary = [`${counts.published ?? 0} 篇已发布`, counts.changed ? `${counts.changed} 篇有未发布修改` : "", `${counts.draft ?? 0} 篇草稿`, counts.withdrawn ? `${counts.withdrawn} 篇已撤回` : ""].filter(Boolean).join(" · ");
  const busy = recycle.isPending || recover.isPending;
  return <section className="posts-workspace">
    <div className="admin-page-heading"><div><h1>文章</h1><p className="admin-page-description">{summary}</p></div><div className="admin-page-actions">
      {!recycled && <button ref={transferButton} className="btn btn-secondary" aria-expanded={transferOpen} aria-controls="content-transfer" onClick={() => setTransferOpen(value => !value)}>导入与导出</button>}
      <button className="btn btn-primary" onClick={newArticle} disabled={create.isPending}>{create.isPending ? "正在创建…" : "新建文章"}</button>
    </div></div>
    {!recycled && <ContentTransfer id="content-transfer" articles={query.data?.items ?? []} hidden={!transferOpen} onClose={() => { setTransferOpen(false); transferButton.current?.focus(); }} />}
    <div className="admin-list-filters">
      <label className="form-field">搜索标题<input type="search" value={keyword} onChange={event => setKeyword(event.target.value)} placeholder="查找文章或草稿" /></label>
      {recycled ? <span /> : <label className="form-field">状态<select value={status} onChange={event => setStatus(event.target.value)}><option value="all">全部文章</option>{Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>}
      <div className="admin-list-tools"><div className="view-switch" role="group" aria-label="文章视图"><button aria-pressed={!recycled} onClick={() => switchView(false)}>文章</button><button aria-pressed={recycled} onClick={() => switchView(true)}>回收站</button></div><p className="admin-list-count" role="status">{query.isFetching ? "读取中…" : `${query.data?.items.length ?? 0} 篇`}</p></div>
    </div>
    {(error || query.error) && <p className="error" role="alert">{error || query.error?.message}</p>}
    {notice && <p className="admin-notice" role="status">{notice}</p>}
    {recycled && <p className="admin-recycle-note">回收站里的文章不会出现在前台，也不能编辑。所有版本都保留着，恢复后回到文章列表；不会自动清空。</p>}
    <div className="admin-list-heading" aria-hidden="true"><span>标题</span><span>状态</span><span>{recycled ? "移入时间" : "最后保存"}</span><span /></div>
    {/* The whole title opens the editor. Per row: the public page, or a way to recycle/restore. */}
    <ul className="admin-post-list">{query.data?.items.map(item => <li key={item.id}>
      <div className="admin-post-identity">{recycled ? <span className="admin-post-title" data-untitled={!item.title || undefined}>{titleOf(item)}</span> : <Link href={`/admin/posts/${item.id}/edit`} className="admin-post-title" data-untitled={!item.title || undefined}>{titleOf(item)}</Link>}<span className="admin-post-slug">{!item.title && item.excerpt ? <span className="admin-post-excerpt">{item.excerpt}</span> : `/${item.draftSlug}`}</span></div>
      <span className="status-badge" data-status={item.status}>{statusLabels[item.status]}</span>
      <time className="admin-post-date" dateTime={recycled ? item.deletedAt ?? item.savedAt : item.savedAt}>{dateTime(recycled ? item.deletedAt ?? item.savedAt : item.savedAt)}</time>
      <div className="admin-post-actions">
        {recycled
          ? <button className="btn-row" disabled={busy} onClick={() => void restore(item)} aria-label={`恢复《${titleOf(item)}》`}>恢复</button>
          : item.publishedRevisionId
            ? <Link className="btn-row" href={`/posts/${item.slug}`} target="_blank" rel="noopener" aria-label={`查看《${titleOf(item)}》公开版`}>公开版<span aria-hidden="true">↗</span></Link>
            : <button className="btn-row danger" disabled={busy} onClick={event => { trigger.current = event.currentTarget; setNotice(""); setPending(item); }} aria-label={`删除《${titleOf(item)}》`}>删除</button>}
      </div>
    </li>)}</ul>
    {!query.isFetching && !query.error && !query.data?.items.length && <p className="admin-list-empty">{recycled ? "回收站是空的。" : keyword || status !== "all" ? "没有匹配的文章。" : "还没有文章。新建一篇，开始写作。"}</p>}
    <Dialog.Root open={!!pending} onOpenChange={open => { if (!open && !recycle.isPending) setPending(null); }}><Dialog.Portal><Dialog.Overlay className="dialog-overlay" /><Dialog.Content className="confirm-dialog" onCloseAutoFocus={event => { event.preventDefault(); trigger.current?.focus(); }}>
      <Dialog.Title>移到回收站</Dialog.Title>
      <Dialog.Description>文章会从列表中移走，所有版本都保留，可以随时在回收站恢复。</Dialog.Description>
      {pending && <p className="publish-object"><strong>{titleOf(pending)}</strong><span className="mono">/posts/{pending.draftSlug}</span></p>}
      <div className="dialog-actions"><Dialog.Close asChild><button className="btn btn-secondary" disabled={recycle.isPending}>取消</button></Dialog.Close><button className="btn btn-danger" disabled={recycle.isPending} onClick={() => void confirmRecycle()}>{recycle.isPending ? "正在移动…" : "移到回收站"}</button></div>
    </Dialog.Content></Dialog.Portal></Dialog.Root>
  </section>;
}
