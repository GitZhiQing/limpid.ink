"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { apiRequest } from "@/lib/api-client";
import { ContentTransfer } from "./content-transfer";
import { Drawer, DrawerButton, DrawerHead, DrawerProvider, DrawerSection, useDrawer, useDrawerRow } from "./admin-drawer";
import { Card, FilterChips, PageHeading, Toolbar } from "./admin-page";
import type { ArticleData, ArticleListItem, RevisionSummary } from "@/lib/content";

export const statusLabels = { draft: "草稿", published: "已发布", changed: "已发布且有修改", withdrawn: "撤回" } as const;
type Status = keyof typeof statusLabels;
type Scope = "all" | Status | "recycled";
const formatDay = (input: Date) => new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(input).replaceAll("/", ".");
const formatTime = (input: Date) => new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", hour12: false }).format(input);
// Recent saves show the time of day; older ones only the date.
function dateTime(value: string) {
  const date = new Date(value);
  return formatDay(date) === formatDay(new Date()) ? `今天 ${formatTime(date)}` : formatDay(date);
}
const fullDate = (value: string) => `${formatDay(new Date(value))} ${formatTime(new Date(value))}`;
const titleOf = (item: { title: string }) => item.title || "未命名草稿";
const isPublic = (item: ArticleListItem) => item.status === "published" || item.status === "changed";
const PER_PAGE = 50;
/** Extra columns by the width the list actually has: the drawer takes some of it on wide windows. */
function useColumns() {
  const [level, setLevel] = useState(1);
  const { open } = useDrawer();
  useEffect(() => {
    const element = document.querySelector(".admin-content");
    if (!element) return;
    const measure = () => { const style = getComputedStyle(element); const width = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight); setLevel(width >= 1300 ? 2 : width >= 760 ? 1 : 0); };
    measure();
    const observer = new ResizeObserver(measure); observer.observe(element);
    return () => observer.disconnect();
  }, [open]);
  return level;
}

export function PostsWorkspace({ initial, initialItem, initialView }: { initial: ArticleListItem[]; initialItem: string | null; initialView: "recycled" | null }) {
  return <DrawerProvider initial={initialItem}><Posts initial={initial} initialView={initialView} /></DrawerProvider>;
}

function Posts({ initial, initialView }: { initial: ArticleListItem[]; initialView: "recycled" | null }) {
  const router = useRouter();
  const client = useQueryClient();
  const drawer = useDrawer();
  const [scope, setScope] = useState<Scope>(initialView ?? "all");
  const [keyword, setKeyword] = useState("");
  const [page, setPage] = useState(1);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const recycled = scope === "recycled";
  const columns = useColumns();
  // All articles once (for the counts and the export list); the recycle bin as well, for its count.
  // Status and keyword filter here, so switching filters is instant and the counts stay right.
  const live = useQuery({ queryKey: ["admin-posts", "all"], queryFn: () => apiRequest<{ items: ArticleListItem[] }>("/api/admin/posts?status=all"), initialData: { items: initial } });
  const bin = useQuery({ queryKey: ["admin-posts", "recycled"], queryFn: () => apiRequest<{ items: ArticleListItem[] }>("/api/admin/posts?status=recycled") });
  const create = useMutation({ mutationFn: () => apiRequest<ArticleData>("/api/admin/posts", { method: "POST", body: "{}" }) });
  const items = live.data.items;
  const counts = useMemo(() => items.reduce((total, item) => ({ ...total, [item.status]: (total[item.status] ?? 0) + 1 }), {} as Partial<Record<Status, number>>), [items]);
  const term = keyword.trim().toLowerCase();
  const source = recycled ? bin.data?.items ?? [] : items;
  const filtered = source.filter(item => (recycled || scope === "all" || item.status === scope) && (!term || item.title.toLowerCase().includes(term) || item.draftSlug.includes(term) || item.excerpt.toLowerCase().includes(term)));
  const pages = Math.max(1, Math.ceil(filtered.length / PER_PAGE));
  const current = Math.min(page, pages);
  const shown = filtered.slice((current - 1) * PER_PAGE, current * PER_PAGE);
  const row = useDrawerRow();
  const summary = [`${counts.published ?? 0} 篇已发布`, counts.changed ? `${counts.changed} 篇有未发布修改` : "", `${counts.draft ?? 0} 篇草稿`, counts.withdrawn ? `${counts.withdrawn} 篇已撤回` : ""].filter(Boolean).join(" · ");
  const openKey = drawer.open;
  const openArticle = openKey?.startsWith("post:") ? [...items, ...(bin.data?.items ?? [])].find(item => `post:${item.id}` === openKey) ?? null : null;

  async function newArticle() {
    setError("");
    try { const article = await create.mutateAsync(); router.push(`/admin/posts/${article.id}/edit`); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "创建失败。"); }
  }
  async function refresh() { await client.invalidateQueries({ queryKey: ["admin-posts"] }); router.refresh(); }
  function choose(next: Scope) {
    setScope(next); setPage(1); setNotice(""); setError("");
    if ((next === "recycled") !== recycled && openKey === "transfer") drawer.close();
    // The recycle bin keeps its own address (?view=recycled), as before; the open item stays.
    const params = new URLSearchParams(window.location.search);
    if (next === "recycled") params.set("view", "recycled"); else params.delete("view");
    const query = params.toString();
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  }
  const loading = recycled && bin.isPending;
  const listError = recycled ? bin.error : live.error;

  return <section className="posts-workspace">
    <PageHeading title="文章" summary={summary}>
      {!recycled && <button className="btn btn-secondary" aria-expanded={openKey === "transfer"} onClick={event => openKey === "transfer" ? drawer.close() : drawer.show("transfer", event.currentTarget)}>导入与导出</button>}
      <button className="btn btn-primary" onClick={newArticle} disabled={create.isPending}>{create.isPending ? "正在创建…" : "新建文章"}</button>
    </PageHeading>
    <Toolbar>
      <label className="sr-only" htmlFor="post-search">搜索标题或地址</label>
      <input id="post-search" type="search" value={keyword} onChange={event => { setKeyword(event.target.value); setPage(1); }} placeholder="搜索标题或地址" />
      <FilterChips<Scope> label="文章状态" value={scope} onChange={choose}
        options={[{ value: "all", label: "全部", count: items.length }, { value: "published", label: "已发布", count: counts.published ?? 0 }, { value: "changed", label: "有修改", count: counts.changed ?? 0, hidden: !counts.changed && scope !== "changed" }, { value: "draft", label: "草稿", count: counts.draft ?? 0 }, { value: "withdrawn", label: "撤回", count: counts.withdrawn ?? 0, hidden: !counts.withdrawn && scope !== "withdrawn" }]}
        trailing={{ value: "recycled", label: "回收站", count: bin.data?.items.length }} />
      <p className="admin-toolbar-count" role="status">{loading ? "读取中…" : `${filtered.length} 篇`}</p>
    </Toolbar>
    {(error || listError) && <p className="error" role="alert">{error || listError?.message}</p>}
    {notice && <p className="admin-notice" role="status">{notice}</p>}
    {recycled && <p className="admin-recycle-note">回收站里的文章不会出现在前台，也不能编辑。所有版本都保留着，恢复后回到文章列表；不会自动清空。</p>}
    <Card className="table-card">
      {shown.length > 0 && <table className="data-table post-table">
        <thead><tr>
          <th scope="col">标题</th>
          {columns >= 1 && <><th scope="col">分类</th><th scope="col">标签</th></>}
          {columns >= 2 && <><th scope="col" className="cell-number">字数</th><th scope="col" className="cell-number">版本</th></>}
          <th scope="col">状态</th><th scope="col">{recycled ? "移入时间" : "最后保存"}</th><th scope="col"><span className="sr-only">详情</span></th>
        </tr></thead>
        <tbody>{shown.map(item => <tr key={item.id} {...row(`post:${item.id}`)}>
          <td className="cell-fill">
            {item.pinned && !recycled && <span className="pin-mark">[置顶]</span>}
            {recycled
              ? <span className="post-title" data-untitled={!item.title || undefined}>{titleOf(item)}</span>
              : <Link href={`/admin/posts/${item.id}/edit`} className="post-title" data-untitled={!item.title || undefined} title="打开编辑器">{titleOf(item)}</Link>}
            <span className="post-slug">{!item.title && item.excerpt ? item.excerpt : `/${item.draftSlug}`}</span>
          </td>
          {columns >= 1 && <>
            <td className="cell-nowrap cell-muted">{item.category?.name ?? <span className="none">—</span>}</td>
            <td className="cell-nowrap">{item.tags.length ? <span className="tag-list-inline">{item.tags.map(tag => <span key={tag.id} className="tag-text">{tag.name}</span>)}</span> : <span className="none">—</span>}</td>
          </>}
          {columns >= 2 && <><td className="cell-number">{item.characters.toLocaleString("zh-CN")}</td><td className="cell-number">{item.draftNumber}</td></>}
          <td className="cell-nowrap"><span className="status-badge" data-status={item.status}>{statusLabels[item.status]}</span></td>
          <td className="cell-date"><time dateTime={recycled ? item.deletedAt ?? item.savedAt : item.savedAt}>{dateTime(recycled ? item.deletedAt ?? item.savedAt : item.savedAt)}</time></td>
          <td className="cell-actions"><DrawerButton drawerKey={`post:${item.id}`} label={`《${titleOf(item)}》详情`} /></td>
        </tr>)}</tbody>
      </table>}
      {!loading && !listError && !filtered.length && <p className="data-table-empty">{recycled ? "回收站是空的。" : keyword || scope !== "all" ? "没有匹配的文章。" : "还没有文章。新建一篇，开始写作。"}</p>}
      {filtered.length > PER_PAGE && <div className="card-footer"><span>共 {filtered.length} 篇 · 每页 {PER_PAGE} 篇</span><SimplePager label="文章分页" page={current} pages={pages} go={setPage} /></div>}
    </Card>
    {/* Import and export stays mounted while closed, so chosen files and a checked plan survive. */}
    <ContentTransfer articles={items} open={openKey === "transfer"} />
    {openArticle && <PostDrawer key={openArticle.id} item={openArticle} steps={shown.map(item => `post:${item.id}`)} refresh={refresh} notice={text => { setNotice(text); setError(""); }} />}
  </section>;
}

export function SimplePager({ label, page, pages, go }: { label: string; page: number; pages: number; go: (page: number) => void }) {
  return <nav className="pager" aria-label={label}>
    <button className="text-button" disabled={page <= 1} onClick={() => go(page - 1)}>← 上一页</button>
    <span className="pager-status">{page} / {pages}</span>
    <button className="text-button" disabled={page >= pages} onClick={() => go(page + 1)}>下一页 →</button>
  </nav>;
}

/** One article's drawer: properties, the latest versions, and moving it out of the way. */
function PostDrawer({ item, steps, refresh, notice }: { item: ArticleListItem; steps: string[]; refresh: () => Promise<void>; notice: (text: string) => void }) {
  const { close } = useDrawer();
  const [confirm, setConfirm] = useState<"recycle" | "unpublish" | null>(null);
  const [error, setError] = useState("");
  const trigger = useRef<HTMLButtonElement | null>(null);
  const recycled = !!item.deletedAt;
  const revisions = useQuery({ queryKey: ["revisions", item.id, "latest"], queryFn: () => apiRequest<{ items: RevisionSummary[]; nextBefore: number | null }>(`/api/admin/posts/${item.id}/revisions`), enabled: !recycled });
  const act = useMutation({ mutationFn: (action: "recycle" | "unpublish" | "restore") => apiRequest<ArticleData>(action === "restore" ? `/api/admin/posts/${item.id}/recycle/restore` : `/api/admin/posts/${item.id}/${action}`, { method: "POST", body: JSON.stringify({ expectedVersion: item.version }) }) });
  async function run(action: "recycle" | "unpublish" | "restore") {
    setError("");
    try {
      await act.mutateAsync(action); setConfirm(null);
      // The list refreshes before the notice, so the notice never contradicts what is on screen.
      if (action !== "unpublish") close();
      await refresh();
      notice(action === "recycle" ? `《${titleOf(item)}》已移到回收站。` : action === "restore" ? `《${titleOf(item)}》已恢复到文章列表。` : `《${titleOf(item)}》已撤回，公开页面不再显示。`);
    } catch (failure) { setConfirm(null); setError(failure instanceof Error ? failure.message : "操作未成功。"); }
  }
  const latest = revisions.data?.items.slice(0, 4) ?? [];
  return <Drawer kind="文章" label={`《${titleOf(item)}》详情`} steps={steps}>
    <DrawerHead eyebrow={<><span className="status-badge" data-status={item.status}>{statusLabels[item.status]}</span><span>草稿第 {item.draftNumber} 版</span></>} title={titleOf(item)} sub={`/posts/${item.draftSlug}`}>
      {recycled
        ? <button className="btn btn-primary btn-sm" disabled={act.isPending} onClick={() => void run("restore")}>{act.isPending ? "正在恢复…" : "恢复到文章列表"}</button>
        : <Link className="btn btn-primary btn-sm" href={`/admin/posts/${item.id}/edit`}>打开编辑器</Link>}
      {isPublic(item) && <Link className="btn btn-secondary btn-sm" href={`/posts/${item.slug}`} target="_blank" rel="noopener">公开版<span aria-hidden="true"> ↗</span></Link>}
    </DrawerHead>
    {error && <DrawerSection><p className="error" role="alert">{error}</p></DrawerSection>}
    <DrawerSection title="属性">
      <dl className="facts">
        <dt>分类</dt><dd>{item.category?.name ?? <span className="muted">不分类</span>}</dd>
        <dt>标签</dt><dd>{item.tags.length ? <span className="tag-list-inline">{item.tags.map(tag => <span key={tag.id} className="tag-text">{tag.name}</span>)}</span> : <span className="muted">无</span>}</dd>
        <dt>首页置顶</dt><dd>{item.pinned ? "是" : <span className="muted">否</span>}</dd>
        <dt>首次发布</dt><dd className="mono">{item.firstPublishedAt ? fullDate(item.firstPublishedAt) : <span className="muted">未发布</span>}</dd>
        <dt>字数</dt><dd className="mono">{item.characters.toLocaleString("zh-CN")}</dd>
      </dl>
      {!recycled && <p className="drawer-note"><Link href={`/admin/posts/${item.id}/edit`}>在编辑器里修改属性</Link></p>}
    </DrawerSection>
    {!recycled && <DrawerSection title="最近版本" aside={`共 ${item.draftNumber} 个`}>
      {revisions.isPending && <p className="muted" role="status">正在读取…</p>}
      {revisions.error && <p className="error" role="alert">{revisions.error.message}</p>}
      <ul className="plain-list">{latest.map(revision => <li key={revision.id}><span className="mono">第 {revision.number} 版</span><span className="grow mono muted">{fullDate(revision.createdAt)}</span>{revision.published && <span className="status-badge" data-status="published">公开中</span>}</li>)}</ul>
      {item.draftNumber > latest.length && latest.length > 0 && <p className="drawer-note">完整的版本历史在编辑器“更多 → 版本历史”里，可以比较和恢复。</p>}
    </DrawerSection>}
    {recycled
      ? <DrawerSection title="回收站"><p>这篇文章在回收站里：不出现在前台，也不能编辑。所有版本都保留着；恢复后原样回到文章列表。</p></DrawerSection>
      : isPublic(item)
        ? <DrawerSection title="撤回"><p>撤回后公开页面返回 404，内容和历史版本都保留，之后可以再发布。已发布的文章要先撤回，才能移到回收站。</p><button ref={trigger} className="text-button danger" onClick={() => setConfirm("unpublish")}>撤回文章…</button></DrawerSection>
        : <DrawerSection title="移到回收站"><p>从文章列表移走，所有版本都保留，可以随时在回收站恢复。不会自动清空。</p><button ref={trigger} className="text-button danger" onClick={() => setConfirm("recycle")}>移到回收站…</button></DrawerSection>}
    <Dialog.Root open={!!confirm} onOpenChange={open => { if (!open && !act.isPending) setConfirm(null); }}><Dialog.Portal><Dialog.Overlay className="dialog-overlay" /><Dialog.Content className="confirm-dialog" onCloseAutoFocus={event => { event.preventDefault(); trigger.current?.focus(); }}>
      <Dialog.Title>{confirm === "unpublish" ? "确认撤回文章" : "移到回收站"}</Dialog.Title>
      <Dialog.Description>{confirm === "unpublish" ? "撤回后公开页面和 API 返回 404。内容与历史版本仍保留。" : "文章会从列表中移走，所有版本都保留，可以随时在回收站恢复。"}</Dialog.Description>
      <p className="publish-object"><strong>{titleOf(item)}</strong><span className="mono">/posts/{item.draftSlug}</span></p>
      <div className="dialog-actions"><Dialog.Close asChild><button className="btn btn-secondary" disabled={act.isPending}>取消</button></Dialog.Close><button className="btn btn-danger" disabled={act.isPending} onClick={() => confirm && void run(confirm)}>{act.isPending ? "正在处理…" : confirm === "unpublish" ? "确认撤回" : "移到回收站"}</button></div>
    </Dialog.Content></Dialog.Portal></Dialog.Root>
  </Drawer>;
}
