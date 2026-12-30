"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import * as Dialog from "@radix-ui/react-dialog";
import { apiRequest } from "@/lib/api-client";
import { canLeaveEditor } from "@/lib/editor-navigation";
import type { ArticleData } from "@/lib/content";
import { useCommandMenu } from "../command-menu";
import { useToast } from "../ui/toast";
import { PLACE_COOKIE } from "@/lib/admin-place";
import { Icon } from "../../icon";
import { ThemeMenu } from "../../ui/theme-menu";

export const overviewKey = ["overview"] as const;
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

const groups = [
  [["data", "数据"], ["posts", "文章"], ["moments", "小记"], ["media", "素材"]],
  [["comments", "评论"], ["categories", "分类"], ["tags", "标签"]],
  [["account", "账号"], ["trash", "回收站"], ["settings", "设置"]]
] as const;
type Entry = typeof groups[number][number];
function NavEntry({ item: [key, label], phone = false }: { item: Entry; phone?: boolean }) {
  const path = usePathname();
  const href = key === "settings" ? "/admin/settings/site" : key === "account" ? "/admin/settings/account" : `/admin/${key}`;
  const current = path.startsWith("/admin/settings/account") ? "account" : path.split("/")[2];
  return <Link href={href} className={phone ? "lk-tab" : "lk-side-link"} aria-current={current === key ? "page" : undefined} aria-label={label} title={label}>
    <Icon name={key} /><span>{label}</span>
  </Link>;
}

function SidebarBody({ collapse, compact }: { collapse?: () => void; compact?: boolean }) {
  const menu = useCommandMenu();
  const [shortcut, setShortcut] = useState("Ctrl K");
  useEffect(() => { if (/Mac|iPhone|iPad/.test(navigator.platform)) setShortcut("⌘K"); }, []);
  return <>
    <div className="lk-side-head">
      <a href="/" target="_blank" rel="noopener" className="lk-side-brand" aria-label="查看博客">Limpid.Ink<Icon name="external" className="external" /></a>
      <div className="lk-side-tools"><ThemeMenu />{collapse && <button type="button" className="lk-icon-button" onClick={collapse} title={compact ? "展开侧栏" : "收起侧栏"} aria-label={compact ? "展开侧栏" : "收起侧栏"}><Icon name="sidebar" /></button>}</div>
    </div>
    {menu && <button type="button" className="lk-side-search" onClick={menu.open} aria-label={`搜索（${shortcut}）`} title={`搜索（${shortcut}）`}><Icon name="search" /><span>搜索</span><kbd>{shortcut}</kbd></button>}
    <nav className="lk-side-nav" aria-label="后台导航">
      {groups.map(group => <div className="lk-side-group" key={group[0][0]}>{group.map(item => <NavEntry item={item} key={item[0]} />)}</div>)}
    </nav>
  </>;
}

export function Sidebar() {
  const path = usePathname();
  const params = useSearchParams();
  const [open, setOpen] = useState(false);
  const [compact, setCompact] = useState(false);
  const newArticle = useNewArticle();
  useEffect(() => { try { setCompact(localStorage.getItem("limpid:compact-nav") === "1"); } catch { /* Storage is optional. */ } }, []);
  function collapse() {
    setCompact(!compact);
    try { localStorage.setItem("limpid:compact-nav", compact ? "0" : "1"); } catch { /* Storage is optional. */ }
  }
  useEffect(() => {
    setOpen(false);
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
    <aside className="lk-side" data-compact={compact || undefined} aria-label="侧栏"><SidebarBody collapse={collapse} compact={compact} /></aside>
    <header className="lk-topbar">
      <a href="/" className="lk-side-brand" target="_blank" rel="noopener">Limpid.Ink<Icon name="external" className="external" /></a>
      <div className="lk-topbar-tools"><ThemeMenu /><Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Trigger asChild><button type="button" className="lk-topbar-menu" aria-label="打开后台菜单"><Icon name="menu" />菜单</button></Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="lk-side-overlay" />
          <Dialog.Content className="lk-side lk-side-sheet" aria-describedby={undefined} onClick={event => { if ((event.target as Element).closest("a, .lk-side-search")) setOpen(false); }}>
            <Dialog.Title className="sr-only">后台菜单</Dialog.Title>
            <SidebarBody />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root></div>
    </header>
    <nav className="lk-tabs" aria-label="主要入口">
      {groups[0].map(item => <NavEntry key={item[0]} item={item} phone />)}
      <button type="button" className="lk-tab" onClick={() => setOpen(true)}>更多</button>
    </nav>
  </>;
}
