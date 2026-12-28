"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { Command } from "cmdk";
import { apiRequest } from "@/lib/api-client";
import { canLeaveEditor } from "@/lib/editor-navigation";
import type { SearchHit, SearchResults } from "@/lib/search";
import { lineBreakLabel } from "./line-break-options";
import { dataSettings } from "@/lib/settings-sections";

/* ⌘K / Ctrl+K: go anywhere in the admin and find any article, moment, category, tag or image.
   - Inside the Markdown editor the shortcut stays "insert link"; everywhere else it opens this menu.
   - Typing filters the page list at once and searches the content after a short pause; a result that
     arrives late for an older query is dropped.
   - Leaving the editor from here asks the editor first (unsaved text is saved, uploads warn). */

type Page = { label: string; href: string; keywords: string[] };
const pages: Page[] = [
  { label: "文章", href: "/admin/posts", keywords: ["wenzhang", "posts", "articles"] },
  { label: "草稿", href: "/admin/posts?status=draft", keywords: ["caogao", "drafts"] },
  { label: "回收站", href: "/admin/trash", keywords: ["huishouzhan", "trash", "recycled"] },
  { label: "小记", href: "/admin/moments", keywords: ["xiaoji", "moments"] },
  { label: "评论", href: "/admin/comments", keywords: ["pinglun", "comments", "回复"] },
  { label: "全站评论", href: "/admin/settings/site#comments", keywords: ["quanzhanpinglun", "评论设置"] },
  { label: "素材", href: "/admin/media", keywords: ["sucai", "meiti", "tupian", "media", "images"] },
  { label: "数据", href: "/admin/data", keywords: ["shuju", "tongji", "data", "activity"] },
  { label: "分类", href: "/admin/categories", keywords: ["fenlei", "categories"] },
  { label: "标签", href: "/admin/tags", keywords: ["biaoqian", "tags"] },
  { label: "设置", href: "/admin/settings/site", keywords: ["站点设置", "shezhi", "zhandian", "zhanming", "settings", "site"] },
  { label: lineBreakLabel, href: "/admin/settings/site#writing", keywords: ["yangehuanhang", "huanhang", "换行设置", "duannei", "xiezuo", "markdown", "breaks"] },
  { label: "首页设置", href: "/admin/settings/site#home", keywords: ["shouye", "zhiding", "home", "pinned"] },
  { label: "Agent Skills", href: "/admin/settings/site#agent-skills", keywords: ["agent", "skills", "密钥", "api", "miji"] },
  { label: "关于页", href: "/admin/posts/about", keywords: ["关于页面", "编辑关于", "guanyu", "about"] },
  { label: "账号", href: "/admin/settings/account", keywords: ["zhanghao", "mima", "youxiang", "account", "password"] },
  { label: "登录设备", href: "/admin/settings/account#sessions", keywords: ["denglu", "shebei", "sessions", "devices"] },
  { label: "数据管理", href: dataSettings, keywords: ["备份", "导出", "维护", "beifen", "daochu", "shujuguanli", "weihu", "backup", "export", "maintenance"] }
];
const groups: { key: keyof Omit<SearchResults, "query">; label: string }[] = [
  { key: "articles", label: "文章" }, { key: "moments", label: "小记" }, { key: "categories", label: "分类" }, { key: "tags", label: "标签" }, { key: "media", label: "图片" }
];
const DELAY = 160;

type CommandMenuState = { open: () => void };
const CommandMenuContext = createContext<CommandMenuState | null>(null);
/** Opens the menu from a button (the sidebar's "搜索"). */
export function useCommandMenu() { return useContext(CommandMenuContext); }

export function CommandMenuProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  // Opened by a shortcut or a button outside Radix, so remember where focus was to give it back on close.
  const returnTo = useRef<HTMLElement | null>(null);
  const show = useCallback(() => { returnTo.current = document.activeElement as HTMLElement | null; setOpen(true); }, []);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "k") return;
      // In the Markdown editor ⌘K inserts a link (markdown-editor.tsx); leave it to the editor.
      if ((event.target as Element | null)?.closest?.(".cm-editor")) return;
      event.preventDefault();
      setOpen(value => { if (!value) returnTo.current = document.activeElement as HTMLElement | null; return !value; });
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  return <CommandMenuContext.Provider value={{ open: show }}>
    {children}
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="lk-command-overlay" />
        <Dialog.Content className="lk-command" aria-describedby={undefined} onCloseAutoFocus={event => {
          // After going to another page the old trigger may be gone; then let the new page keep focus.
          const target = returnTo.current; returnTo.current = null;
          if (target?.isConnected) { event.preventDefault(); target.focus(); }
        }}>
          <Dialog.Title className="sr-only">搜索与跳转</Dialog.Title>
          <Command label="搜索与跳转" loop shouldFilter={false}><CommandBody close={() => setOpen(false)} /></Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  </CommandMenuContext.Provider>;
}

function CommandBody({ close }: { close: () => void }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResults | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const latest = useRef("");
  const term = query.trim();
  useEffect(() => {
    latest.current = term;
    if (!term) { setResults(null); setState("idle"); return; }
    setState("loading");
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const found = await apiRequest<SearchResults>(`/api/admin/search?q=${encodeURIComponent(term)}`, { signal: controller.signal });
        if (latest.current !== found.query) return;
        setResults(found); setState("idle");
      } catch (error) {
        if (controller.signal.aborted || (error instanceof Error && error.name === "AbortError")) return;
        setState("error");
      }
    }, DELAY);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [term]);

  async function go(href: string) {
    close();
    if (`${location.pathname}${location.search}` === href) return;
    if (!await canLeaveEditor()) return;
    router.push(href);
  }
  const lower = term.toLowerCase();
  const matchedPages = term ? pages.filter(page => page.label.includes(term) || page.keywords.some(word => word.includes(lower))) : pages;
  const hits = results && results.query === term ? groups.map(group => ({ ...group, items: results[group.key] })).filter(group => group.items.length) : [];
  const nothing = !!term && state === "idle" && !!results && !matchedPages.length && !hits.length;

  return <>
    <Command.Input value={query} onValueChange={setQuery} placeholder="搜索文章、小记、标签、图片，或跳到某一页" aria-label="搜索" />
    <Command.List>
      {matchedPages.length > 0 && <Command.Group heading={term ? "页面" : "前往"}>
        {matchedPages.map(page => <Command.Item key={page.href} value={`page:${page.href}`} onSelect={() => void go(page.href)}>
          <span className="lk-command-title">{page.label}</span>
        </Command.Item>)}
      </Command.Group>}
      {hits.map(group => <Command.Group key={group.key} heading={group.label}>
        {group.items.map((hit: SearchHit) => <Command.Item key={`${group.key}:${hit.id}`} value={`${group.key}:${hit.id}`} onSelect={() => void go(hit.href)}>
          <span className="lk-command-title">{hit.title}</span>
          {hit.detail && <span className={`lk-command-detail${hit.detail.startsWith("/") || group.key === "categories" || group.key === "tags" ? " mono" : ""}`}>{hit.detail}</span>}
        </Command.Item>)}
      </Command.Group>)}
      {state === "loading" && !hits.length && <p className="lk-command-status" role="status">正在搜索…</p>}
      {state === "error" && <p className="lk-command-status" role="alert">搜索没有完成，请再试一次。</p>}
      {nothing && <p className="lk-command-status" role="status">没有找到“{term}”</p>}
    </Command.List>
    <div className="lk-command-foot" aria-hidden="true"><span><kbd>↑↓</kbd>选择</span><span><kbd>↵</kbd>打开</span><span><kbd>Esc</kbd>关闭</span></div>
  </>;
}
