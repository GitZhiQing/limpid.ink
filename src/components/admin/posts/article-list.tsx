"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api-client";
import { canLeaveEditor } from "@/lib/editor-navigation";
import { fullDay, shortDate, statusHints, statusLabels } from "@/lib/admin-format";
import type { ArticleData, ArticleListItem } from "@/lib/content";
import type { WithUndo } from "@/lib/undo";
import { Menu, type MenuEntry } from "../ui/popover";
import { useToast } from "../ui/toast";
import { overviewKey, useNewArticle } from "../shell/sidebar";
import { ContentTransfer } from "./content-transfer";

/* The article list column: beside the editor, so switching articles is one click and the
   list stays put. Filters come from the sidebar through the address (?status, ?category, ?tag); the
   column itself only searches and sorts. It can widen into a table for tidying up. */

const postsKey = ["admin-posts", "all"] as const;
export function usePosts(initial?: ArticleListItem[]) {
  return useQuery({ queryKey: postsKey, queryFn: () => apiRequest<{ items: ArticleListItem[] }>("/api/admin/posts?status=all"), initialData: initial ? { items: initial } : undefined });
}

const titleOf = (item: Pick<ArticleListItem, "title" | "excerpt">) => item.title || item.excerpt.slice(0, 30) || "未命名草稿";
const isPublic = (item: ArticleListItem) => item.status === "published" || item.status === "changed";
type Sort = "saved" | "published";

/** The filter the sidebar set, in words, for the column's heading. */
function useFilter(items: ArticleListItem[]) {
  const params = useSearchParams();
  const status = params.get("status") as ArticleListItem["status"] | null;
  const category = params.get("category"), tag = params.get("tag");
  const label = status && status in statusLabels ? statusLabels[status]
    : category ? items.find(item => item.category?.slug === category)?.category?.name ?? category
    : tag ? `#${items.flatMap(item => item.tags).find(item => item.slug === tag)?.name ?? tag}` : "全部文章";
  const match = (item: ArticleListItem) => (!status || item.status === status) && (!category || item.category?.slug === category) && (!tag || item.tags.some(entry => entry.slug === tag));
  return { label, match, query: params.toString() };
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
  const act = useArticleAction();
  const newArticle = useNewArticle();
  const term = keyword.trim().toLowerCase();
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
  const heading = <div className="lk-list-head">
    <h1 className="lk-list-title">{filter.label}<span className="lk-list-count">{shown.length}</span></h1>
    <span className="lk-list-tools">
      <button type="button" className="lk-icon-button" aria-label="新建文章" title="新建文章（Ctrl/⌘ N）" onClick={() => void newArticle.run()} disabled={newArticle.pending}>＋</button>
      <Menu label="列表操作" items={tools} trigger={<button type="button" className="lk-icon-button" aria-label="列表操作">⋯</button>} />
    </span>
  </div>;
  const search = <div className="lk-list-search">
    <label className="sr-only" htmlFor="post-search">搜索标题或地址</label>
    <input id="post-search" type="search" value={keyword} onChange={event => setKeyword(event.target.value)} placeholder="搜索" />
  </div>;
  const empty = posts.isPending ? null : <p className="lk-list-empty">{term || filter.query ? "没有匹配的文章" : "还没有文章"}{!term && !filter.query && <><br /><button type="button" className="lk-link-button" onClick={() => void newArticle.run()}>新建一篇</button></>}</p>;

  if (table) return <section className="lk-article-table" aria-label="文章表格">
    {heading}{search}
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
        <td className="lk-row-tools"><Menu label={`《${titleOf(item)}》操作`} items={rowMenu(item, act, leave(item.id))} trigger={<button type="button" className="lk-icon-button" aria-label={`《${titleOf(item)}》操作`}>⋯</button>} /></td>
      </tr>)}</tbody>
    </table> : empty}
    <ContentTransfer articles={items} open={transfer} onOpenChange={setTransfer} />
  </section>;

  return <nav className="lk-list" aria-label="文章列表">
    {heading}{search}
    {posts.error && <p className="error" role="alert">{posts.error.message}</p>}
    <ol className="lk-list-items">{shown.map(item => <li key={item.id} className="lk-list-item" aria-current={openId === item.id ? "page" : undefined}>
      <Link href={href(item.id)} className="lk-list-link" onClick={event => { if (event.metaKey || event.ctrlKey || event.shiftKey) return; event.preventDefault(); void open(item.id); }}>
        <span className="lk-list-name" data-untitled={!item.title || undefined}>{item.pinned && <span className="lk-pin">[置顶]</span>}{titleOf(item)}</span>
        {item.excerpt && item.title && <span className="lk-list-excerpt">{item.excerpt}</span>}
        <span className="lk-list-meta"><time dateTime={item.savedAt}>{shortDate(sort === "published" ? item.firstPublishedAt ?? item.savedAt : item.savedAt)}</time><span aria-hidden="true"> · </span><span className="lk-status" data-status={item.status} title={statusHints[item.status]}>{statusLabels[item.status]}</span></span>
      </Link>
      <Menu label={`《${titleOf(item)}》操作`} items={rowMenu(item, act, leave(item.id))} trigger={<button type="button" className="lk-icon-button lk-list-more" aria-label={`《${titleOf(item)}》操作`}>⋯</button>} />
    </li>)}</ol>
    {!shown.length && empty}
    <ContentTransfer articles={items} open={transfer} onOpenChange={setTransfer} />
  </nav>;
}
