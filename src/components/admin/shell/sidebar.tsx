"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as Dialog from "@radix-ui/react-dialog";
import { apiRequest } from "@/lib/api-client";
import { canLeaveEditor } from "@/lib/editor-navigation";
import type { AdminOverview } from "@/lib/overview";
import type { ArticleData } from "@/lib/content";
import { useCommandMenu } from "../command-menu";
import { LogoutButton } from "../logout-button";
import { useToast } from "../ui/toast";
import { SidebarCategories } from "./sidebar-categories";
import { PLACE_COOKIE } from "@/lib/admin-place";

/* The admin sidebar (plan 4.1): what you can make, where things are, and how many of each.
   Article states, categories and tags filter the article list through its address, the same
   parameters the public archive uses (?status=draft, ?category=essay, ?tag=tools). Counts come from
   /api/admin/overview; any page that changes them invalidates ["overview"]. */

export const overviewKey = ["overview"] as const;
export function useOverview() {
  return useQuery({ queryKey: overviewKey, queryFn: () => apiRequest<AdminOverview>("/api/admin/overview"), staleTime: 10_000 });
}

/** "＋ 新文章": make an empty draft and open it in the editor. Also bound to Ctrl/⌘ N on the admin pages
 *  (outside text fields), where the browser's own "new window" is rarely wanted. */
export function useNewArticle() {
  const router = useRouter();
  const client = useQueryClient();
  const toast = useToast();
  const create = useMutation({ mutationFn: () => apiRequest<ArticleData>("/api/admin/posts", { method: "POST", body: "{}" }) });
  return {
    pending: create.isPending,
    async run() {
      if (create.isPending || !await canLeaveEditor()) return;
      try {
        const article = await create.mutateAsync();
        void client.invalidateQueries({ queryKey: ["admin-posts"] }); void client.invalidateQueries({ queryKey: overviewKey });
        router.push(`/admin/posts/${article.id}`);
      } catch (failure) { toast.show({ message: failure instanceof Error ? failure.message : "没能新建文章。", tone: "error" }); }
    }
  };
}

const states = [["draft", "草稿"], ["published", "已发布"], ["changed", "有修改"], ["withdrawn", "已撤回"]] as const;

function Count({ value }: { value: number | undefined }) {
  return value === undefined ? null : <span className="lk-side-count">{value}</span>;
}

function SidebarBody() {
  const path = usePathname();
  const params = useSearchParams();
  const overview = useOverview();
  const data = overview.data;
  const menu = useCommandMenu();
  const newArticle = useNewArticle();
  const [shortcut, setShortcut] = useState("Ctrl K");
  useEffect(() => { if (/Mac|iPhone|iPad/.test(navigator.platform)) setShortcut("⌘K"); }, []);
  const inPosts = path.startsWith("/admin/posts");
  const filter = inPosts ? { status: params.get("status"), category: params.get("category"), tag: params.get("tag") } : { status: null, category: null, tag: null };
  const current = (match: boolean) => match ? "page" as const : undefined;
  const allArticles = inPosts && !filter.status && !filter.category && !filter.tag;

  return <>
    <div className="lk-side-head">
      <Link href="/admin/posts" className="lk-side-brand">Limpid.Ink</Link>
      {menu && <button type="button" className="lk-side-search" onClick={menu.open} aria-label={`搜索（${shortcut}）`}><span aria-hidden="true">搜索</span><kbd>{shortcut}</kbd></button>}
    </div>
    <div className="lk-side-create">
      <button type="button" className="lk-side-new" onClick={() => void newArticle.run()} disabled={newArticle.pending}>＋ 新文章</button>
      <Link href="/admin/moments" className="lk-side-new">＋ 小记</Link>
    </div>
    <nav className="lk-side-nav" aria-label="后台导航">
      <div className="lk-side-group">
        <Link href="/admin/posts" className="lk-side-link" aria-current={current(allArticles)}>文章<Count value={data?.articles.all} /></Link>
        {states.map(([key, label]) => (data?.articles[key] || filter.status === key) ? <Link key={key} href={`/admin/posts?status=${key}`} className="lk-side-link lk-side-sub" aria-current={current(filter.status === key)}>{label}<Count value={data?.articles[key]} /></Link> : null)}
        <Link href="/admin/moments" className="lk-side-link" aria-current={current(path.startsWith("/admin/moments"))}>小记<Count value={data?.moments} /></Link>
        <Link href="/admin/media" className="lk-side-link" aria-current={current(path.startsWith("/admin/media"))}>素材<Count value={data?.media} /></Link>
      </div>
      <SidebarCategories current={filter.category} items={data?.categories} />
      <div className="lk-side-group" role="group" aria-labelledby="lk-side-tags">
        <p className="lk-side-label" id="lk-side-tags"><span>标签</span></p>
        {data?.tags.map(item => <Link key={item.id} href={`/admin/posts?tag=${encodeURIComponent(item.slug)}`} className="lk-side-link lk-side-sub" aria-current={current(filter.tag === item.slug)}><span className="lk-side-hash" aria-hidden="true">#</span>{item.name}<Count value={item.count} /></Link>)}
        <Link href="/admin/tags" className="lk-side-link lk-side-sub lk-side-quiet" aria-current={current(path.startsWith("/admin/tags"))}>全部标签<Count value={data?.tagTotal} /></Link>
      </div>
    </nav>
    <div className="lk-side-foot">
      <Link href="/admin/trash" className="lk-side-link" aria-current={current(path.startsWith("/admin/trash"))}>回收站<Count value={data?.trash || undefined} /></Link>
      <Link href="/admin/settings/site" className="lk-side-link" aria-current={current(path.startsWith("/admin/settings"))}>设置</Link>
      <a href="/" className="lk-side-link" target="_blank" rel="noopener">查看博客<span className="lk-side-external" aria-hidden="true">↗</span></a>
      <LogoutButton />
    </div>
  </>;
}

/** Phones (≤640px, plan 4.3): five tabs at the bottom — 文章, 小记, 素材, 设置 and 搜索. Hidden while an
 *  article is open, so the editor keeps the height. The rest of the sidebar stays behind "菜单". */
function PhoneTabs() {
  const path = usePathname();
  const menu = useCommandMenu();
  const tab = (href: string, label: string, match: string) => <Link href={href} className="lk-tab" aria-current={path.startsWith(match) ? "page" : undefined}>{label}</Link>;
  return <nav className="lk-tabs" aria-label="主要入口">
    {tab("/admin/posts", "文章", "/admin/posts")}
    {tab("/admin/moments", "小记", "/admin/moments")}
    {tab("/admin/media", "素材", "/admin/media")}
    {tab("/admin/settings/site", "设置", "/admin/settings")}
    {menu && <button type="button" className="lk-tab" onClick={menu.open}>搜索</button>}
  </nav>;
}

/** Desktop: a fixed sidebar. ≤900px: a slim top bar whose menu opens the same sidebar from the left;
 *  ≤640px also the tabs at the bottom. */
export function Sidebar() {
  const path = usePathname();
  const params = useSearchParams();
  const [open, setOpen] = useState(false);
  const newArticle = useNewArticle();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setOpen(false); }, [path, params.toString()]);
  // Where the owner is, for /admin to return to (a year; admin paths only, checked when read).
  useEffect(() => {
    const query = params.toString();
    document.cookie = `${PLACE_COOKIE}=${encodeURIComponent(query ? `${path}?${query}` : path)}; path=/admin; max-age=31536000; samesite=lax`;
  }, [path, params]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "n") return;
      if ((event.target as Element | null)?.closest?.("input, textarea, select, [contenteditable=true], .cm-editor")) return;
      event.preventDefault(); void newArticle.run();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [newArticle]);
  return <>
    <aside className="lk-side" aria-label="侧栏"><SidebarBody /></aside>
    <header className="lk-topbar">
      <Link href="/admin/posts" className="lk-side-brand">Limpid.Ink</Link>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Trigger asChild><button type="button" className="lk-topbar-menu" aria-label="打开后台菜单"><span className="lk-topbar-icon" aria-hidden="true" />菜单</button></Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="lk-side-overlay" />
          <Dialog.Content className="lk-side lk-side-sheet" aria-describedby={undefined}>
            <Dialog.Title className="sr-only">后台菜单</Dialog.Title>
            <SidebarBody />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </header>
    <PhoneTabs />
  </>;
}
