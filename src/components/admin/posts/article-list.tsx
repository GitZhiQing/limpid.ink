"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api-client";
import { canLeaveEditor } from "@/lib/editor-navigation";
import { statusHints, statusLabels } from "@/lib/admin-format";
import { fullDay, shortDate } from "@/lib/date-format";
import type { ArticleData, ArticleListItem } from "@/lib/content";
import type { WithUndo } from "@/lib/undo";
import { Menu, Popover, type MenuEntry } from "../ui/popover";
import { Icon } from "../../icon";
import { liveCategories, liveTags, useTaxonomy } from "../editor/taxonomy-state";
import { useToast } from "../ui/toast";
import { overviewKey, useNewArticle } from "../shell/new-article";
import { ContentTransfer } from "./content-transfer";

/** Filters and search stay beside the document; the layout keeps their state while switching articles. */

const postsKey = ["admin-posts", "all"] as const;
export function usePosts(initial?: ArticleListItem[]) {
  return useQuery({ queryKey: postsKey, queryFn: () => apiRequest<{ items: ArticleListItem[] }>("/api/admin/posts?status=all"), initialData: initial ? { items: initial } : undefined });
}

const titleOf = (item: Pick<ArticleListItem, "title" | "excerpt">) => item.title || item.excerpt.slice(0, 30) || "未命名草稿";
const isPublic = (item: ArticleListItem) => item.status === "published" || item.status === "changed";
type Sort = "saved" | "published";

const tabs = [["", "全部"], ["draft", "草稿"], ["published", "已发布"], ["withdrawn", "已撤回"]] as const;
const inTab = (item: ArticleListItem, status: string) => status === "published" ? isPublic(item) : !status || item.status === status;

/** Keep the current document mounted when only the list filters change. */
function useFilter(items: ArticleListItem[]) {
  const params = useSearchParams();
  const taxonomy = useTaxonomy();
  const categories = liveCategories(taxonomy.data), tags = liveTags(taxonomy.data);
  const status = params.get("status") ?? "";
  const category = params.get("category"), tag = params.get("tag");
  const label = category ? categories.find(item => item.slug === category)?.name ?? category
    : tag ? `#${tags.find(item => item.slug === tag)?.name ?? tag}` : "文章";
  const related = (item: ArticleListItem) => (!category || item.category?.slug === category) && (!tag || item.tags.some(entry => entry.slug === tag));
  const match = (item: ArticleListItem) => inTab(item, status) && related(item);
  const scoped = items.filter(related);
  const changed = scoped.filter(item => item.status === "changed").length;
  function update(key: string, value: string) {
    const next = new URLSearchParams(window.location.search);
    if (value) next.set(key, value); else next.delete(key);
    window.history.replaceState(null, "", window.location.pathname + (next.size ? `?${next}` : ""));
  }
  const controls = <div className="lk-post-filters">
    <div className="lk-post-tabs" role="group" aria-label="文章状态">
      {tabs.map(([key, name]) => <button type="button" key={key} aria-pressed={key === (status === "changed" ? "published" : status)} onClick={() => update("status", key)}>{name}<small>{scoped.filter(item => inTab(item, key)).length}</small></button>)}
    </div>
    {(changed > 0 || status === "changed") && (!status || status === "changed" || status === "published") && <button type="button" className="lk-outstanding" aria-pressed={status === "changed"} onClick={() => update("status", status === "changed" ? "published" : "changed")}>有未发布改动 {changed}</button>}
  </div>;
  const picker = <Popover label="按分类和标签筛选" align="end" className="lk-post-picker" trigger={<button type="button" className="lk-icon-button" aria-label="筛选分类和标签" title="筛选分类和标签" data-filtered={!!(category || tag) || undefined}><Icon name="filter" /></button>}>
    <label>分类<select value={category ?? ""} onChange={e => update("category", e.target.value)}><option value="">全部分类</option>{categories.map(c => <option key={c.id} value={c.slug}>{c.name}</option>)}</select></label>
    <label>标签<select value={tag ?? ""} onChange={e => update("tag", e.target.value)}><option value="">全部标签</option>{tags.map(t => <option key={t.id} value={t.slug}>#{t.name}</option>)}</select></label>
  </Popover>;
  return { label, match, controls, picker, query: params.toString(), reset: () => window.history.replaceState(null, "", window.location.pathname) };
}

/** Run an article action that may be undone, then refresh what shows it. */
function useArticleAction() {
  const client = useQueryClient();
  const toast = useToast();
  const refresh = async () => {
    await Promise.all([client.invalidateQueries({ queryKey: ["admin-posts"] }), client.invalidateQueries({ queryKey: overviewKey }), client.invalidateQueries({ queryKey: ["trash"] })]);
  };
  const mutation = useMutation({ mutationFn: ({ id, action, version }: { id: string; action: "unpublish" | "recycle"; version: number }) => apiRequest<WithUndo<ArticleData>>(`/api/admin/posts/${id}/${action}`, { method: "POST", body: JSON.stringify({ expectedVersion: version }) }) });
  return {
    pending: mutation.isPending,
    async run(item: Pick<ArticleListItem, "id" | "version" | "title" | "excerpt">, action: "unpublish" | "recycle", after?: () => void) {
      try {
        const result = await mutation.mutateAsync({ id: item.id, action, version: item.version });
        await refresh(); after?.();
        toast.show({ message: action === "recycle" ? `《${titleOf(item)}》已移到回收站` : `《${titleOf(item)}》已撤回`, undo: result.undo, after: refresh });
        return result;
      } catch (failure) {
        toast.show({ message: failure instanceof Error ? failure.message : "操作没有完成。", tone: "error" });
        return null;
      }
    }
  };
}

function rowMenu(item: ArticleListItem, act: ReturnType<typeof useArticleAction>, leave: () => void): MenuEntry[] {
  return [
    { kind: "link", label: "打开", href: `/admin/posts/${item.id}` },
    ...(isPublic(item) ? [{ kind: "link" as const, label: "查看公开版", href: `/posts/${item.slug}`, external: true }] : []),
    { kind: "separator" },
    isPublic(item)
      ? { label: "撤回", tone: "danger" as const, onSelect: () => void act.run(item, "unpublish") }
      : { label: "移到回收站", tone: "danger" as const, onSelect: () => void act.run(item, "recycle", leave) }
  ];
}

export function ArticleList({ initial }: { initial: ArticleListItem[] }) {
  const router = useRouter();
  const params = useParams<{ id?: string }>();
  const openId = params.id ?? null;
  const posts = usePosts(initial);
  const items = useMemo(() => posts.data?.items ?? [], [posts.data]);
  const filter = useFilter(items);
  const [keyword, setKeyword] = useState("");
  const [sort, setSort] = useState<Sort>("saved");
  const [table, setTable] = useState(false);
  const [transfer, setTransfer] = useState(false);
  // A command-menu jump must also reveal the document behind the expanded table.
  useEffect(() => { setTable(false); }, [openId]);
  const act = useArticleAction();
  const newArticle = useNewArticle();
  const term = keyword.trim().toLowerCase();
  const clearQuery = () => { setKeyword(""); filter.reset(); };
  const shown = items
    .filter(item => filter.match(item) && (!term || item.title.toLowerCase().includes(term) || item.draftSlug.includes(term) || item.excerpt.toLowerCase().includes(term)))
    .sort((a, b) => sort === "published" ? (b.firstPublishedAt ?? "").localeCompare(a.firstPublishedAt ?? "") || b.savedAt.localeCompare(a.savedAt) : b.savedAt.localeCompare(a.savedAt));
  const keep = filter.query ? `?${filter.query}` : "";
  const href = (id: string) => `/admin/posts/${id}${keep}`;
  // Leaving the article that was just recycled: back to the list with the same filter.
  const leave = (id: string) => () => { if (openId === id) router.push(`/admin/posts${keep}`); };
  async function open(id: string) {
    setTable(false);
    if (openId === id) return;
    if (!await canLeaveEditor()) return;
    router.push(href(id));
  }

  const tools: MenuEntry[] = [
    { label: table ? "收起表格" : "展开成表格", onSelect: () => setTable(value => !value) },
    { label: "排序：最近编辑", onSelect: () => setSort("saved"), hint: sort === "saved" ? "✓" : undefined },
    { label: "排序：发布时间", onSelect: () => setSort("published"), hint: sort === "published" ? "✓" : undefined },
    { kind: "separator" },
    { label: "导入与导出…", onSelect: () => setTransfer(true) }
  ];
  const filterTitle = filter.label !== "文章" ? <div className="lk-list-context"><h2>{filter.label}</h2><span>{shown.length}</span></div> : null;
  const toolbar = <div className="lk-list-toolbar">
    <div className="lk-list-toolbar-tabs">{filter.controls}</div>
    <button type="button" className="lk-icon-button" aria-label="新建文章" title="新建文章（Ctrl/⌘ N）" onClick={() => { clearQuery(); void newArticle.run(); }} disabled={newArticle.pending}><Icon name="plus" /></button>
    <Menu label="列表操作" items={tools} trigger={<button type="button" className="lk-icon-button" aria-label="列表操作"><Icon name="more" /></button>} />
  </div>;
  const search = <>
    <div className="lk-list-search">
      <label className="sr-only" htmlFor="post-search">搜索标题或地址</label>
      <input id="post-search" type="search" value={keyword} onChange={event => setKeyword(event.target.value)} placeholder="搜索标题、摘要或地址" />
      {filter.picker}
      {(term || filter.query) && <button type="button" className="lk-icon-button" aria-label="清除筛选" title="清除筛选" onClick={clearQuery}><Icon name="close" /></button>}
    </div>
    {(!term || "关于页 about".includes(term)) && <Link href={href("about")} prefetch={false} className="lk-fixed-page" aria-current={openId === "about" ? "page" : undefined}
      onClick={event => { if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); void open("about"); }}>
      <Icon name="posts" /><span>关于</span><small>固定页面</small>
    </Link>}
  </>;
  const empty = posts.isPending ? null : <p className="lk-list-empty">{term || filter.query ? "没有匹配的文章" : "还没有文章"}{!term && !filter.query && <><br /><button type="button" className="lk-link-button" onClick={() => void newArticle.run()}>新建一篇</button></>}</p>;

  if (table) return <section className="lk-article-table" aria-label="文章表格">
    <h1 className="sr-only">文章</h1>
    {filterTitle}{toolbar}{search}
    {posts.error && <p className="error" role="alert">{posts.error.message}</p>}
    {shown.length ? <table className="lk-table">
      <thead><tr><th scope="col">标题</th><th scope="col">分类</th><th scope="col">标签</th><th scope="col" className="lk-num">字数</th><th scope="col" className="lk-num">版本</th><th scope="col">状态</th><th scope="col">{sort === "published" ? "首次发布" : "最后保存"}</th><th scope="col"><span className="sr-only">操作</span></th></tr></thead>
      <tbody>{shown.map(item => <tr key={item.id} aria-current={openId === item.id ? "true" : undefined} onClick={event => { if (!(event.target as Element).closest("a, button")) void open(item.id); }}>
        <td className="lk-cell-title">{item.pinned && <span className="lk-pin">[置顶]</span>}<Link href={href(item.id)} onClick={() => setTable(false)} data-untitled={!item.title || undefined}>{titleOf(item)}</Link></td>
        <td>{item.category?.name ?? <span className="lk-none">—</span>}</td>
        <td>{item.tags.length ? item.tags.map(tag => `#${tag.name}`).join(" ") : <span className="lk-none">—</span>}</td>
        <td className="lk-num">{item.characters.toLocaleString("zh-CN")}</td>
        <td className="lk-num">{item.draftNumber}</td>
        <td><span className="lk-status" data-status={item.status} title={statusHints[item.status]}>{statusLabels[item.status]}</span></td>
        <td className="lk-date">{fullDay(sort === "published" ? item.firstPublishedAt ?? item.savedAt : item.savedAt)}</td>
        <td className="lk-row-tools"><Menu label={`《${titleOf(item)}》操作`} items={rowMenu(item, act, leave(item.id))} trigger={<button type="button" className="lk-icon-button" aria-label={`《${titleOf(item)}》操作`}><Icon name="more" /></button>} /></td>
      </tr>)}</tbody>
    </table> : empty}
    <ContentTransfer articles={items} open={transfer} onOpenChange={setTransfer} />
  </section>;

  return <nav className="lk-list" aria-label="文章列表">
    <h1 className="sr-only">文章</h1>
    {filterTitle}{toolbar}{search}
    {posts.error && <p className="error" role="alert">{posts.error.message}</p>}
    <ol className="lk-list-items">{shown.map(item => <li key={item.id} className="lk-list-item" aria-current={openId === item.id ? "page" : undefined}>
      <Link href={href(item.id)} className="lk-list-link" onClick={event => { if (event.metaKey || event.ctrlKey || event.shiftKey) return; event.preventDefault(); void open(item.id); }}>
        <span className="lk-list-name" data-untitled={!item.title || undefined}>{item.pinned && <span className="lk-pin">[置顶]</span>}{titleOf(item)}</span>
        {item.excerpt && item.title && <span className="lk-list-excerpt">{item.excerpt}</span>}
        <span className="lk-list-meta"><time dateTime={item.savedAt}>{shortDate(sort === "published" ? item.firstPublishedAt ?? item.savedAt : item.savedAt)}</time><span aria-hidden="true"> · </span><span className="lk-status" data-status={item.status} title={statusHints[item.status]}>{statusLabels[item.status]}</span></span>
      </Link>
      <Menu label={`《${titleOf(item)}》操作`} items={rowMenu(item, act, leave(item.id))} trigger={<button type="button" className="lk-icon-button lk-list-more" aria-label={`《${titleOf(item)}》操作`}><Icon name="more" /></button>} />
    </li>)}</ol>
    {!shown.length && empty}
    <ContentTransfer articles={items} open={transfer} onOpenChange={setTransfer} />
  </nav>;
}
