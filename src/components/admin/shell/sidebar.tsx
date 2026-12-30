"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { PLACE_COOKIE } from "@/lib/admin-place";
import { Icon } from "../../icon";
import { ThemeMenu } from "../../ui/theme-menu";
import { useCommandMenu } from "../command-menu";
import { bottomNav, contentNav, navGroups, navItems, navKeyForPath, primaryNav, type NavItem } from "./navigation";
import { useNewArticle } from "./new-article";

function RailLink({ item, current }: { item: NavItem; current: boolean }) {
  return <Link href={item.href} className="lk-rail-item" aria-current={current ? "page" : undefined} aria-label={item.label}>
    <Icon name={item.icon} />
    <span className="lk-rail-tip" aria-hidden="true">{item.label}</span>
  </Link>;
}

function SheetLink({ item, current, onNavigate }: { item: NavItem; current: boolean; onNavigate: () => void }) {
  return <Link href={item.href} className="lk-sheet-link" aria-current={current ? "page" : undefined} onClick={onNavigate}>
    <Icon name={item.icon} /><span>{item.label}</span>
  </Link>;
}

/** A permanently compact rail on desktop; a grouped navigation sheet and bottom tabs on small screens. */
export function Sidebar() {
  const path = usePathname();
  const params = useSearchParams();
  const menu = useCommandMenu();
  const newArticle = useNewArticle();
  const [menuOpen, setMenuOpen] = useState(false);
  const current = navKeyForPath(path);

  useEffect(() => {
    setMenuOpen(false);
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
    <aside className="lk-rail" aria-label="侧栏">
      <Link href="/" target="_blank" rel="noopener" className="lk-rail-brand" aria-label="查看前台">
        <img src="/icon.svg" alt="" width={28} height={28} />
        <span className="lk-rail-tip" aria-hidden="true">查看前台</span>
      </Link>
      {menu && <button type="button" className="lk-rail-item" aria-label="搜索与跳转（Ctrl K）" onClick={menu.open}>
        <Icon name="search" /><span className="lk-rail-tip" aria-hidden="true">搜索</span>
      </button>}
      <span className="lk-rail-divider" aria-hidden="true" />
      <nav className="lk-rail-nav" aria-label="后台导航">
        <div className="lk-rail-group">
          {primaryNav.map(item => <RailLink key={item.key} item={item} current={current === item.key} />)}
        </div>
        <div className="lk-rail-group" role="group" aria-label="内容">
          {contentNav.map(item => <RailLink key={item.key} item={item} current={current === item.key} />)}
        </div>
      </nav>
      <div className="lk-rail-bottom">
        <div className="lk-rail-bottom-item">
          <ThemeMenu className="lk-rail-theme" />
          <span className="lk-rail-tip" aria-hidden="true">主题</span>
        </div>
        <RailLink item={navItems.data} current={current === "data"} />
        <RailLink item={navItems.settings} current={current === "settings"} />
      </div>
    </aside>

    <header className="lk-mobile-bar">
      <Link href="/" target="_blank" rel="noopener" className="lk-mobile-brand">Limpid.Ink <Icon name="external" /></Link>
      <div className="lk-mobile-tools">
        {menu && <button type="button" className="lk-icon-button" aria-label="搜索与跳转（Ctrl K）" onClick={menu.open}><Icon name="search" /></button>}
        <button type="button" className="lk-icon-button" aria-label="打开后台菜单" onClick={() => setMenuOpen(true)}><Icon name="menu" /></button>
      </div>
    </header>

    <Dialog.Root open={menuOpen} onOpenChange={setMenuOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="lk-sheet-overlay" />
        <Dialog.Content className="lk-sheet" aria-describedby={undefined}>
          <Dialog.Title className="sr-only">后台菜单</Dialog.Title>
          <div className="lk-sheet-head">
            <span className="lk-sheet-brand">Limpid.Ink</span>
            <Dialog.Close asChild><button type="button" className="lk-icon-button" aria-label="关闭菜单"><Icon name="close" /></button></Dialog.Close>
          </div>
          <nav className="lk-sheet-nav" aria-label="后台导航">
            <div className="lk-sheet-primary">
              {primaryNav.map(item => <SheetLink key={item.key} item={item} current={current === item.key} onNavigate={() => setMenuOpen(false)} />)}
            </div>
            {navGroups.map(group => <section key={group.label}>
              <h2>{group.label}</h2>
              {group.items.map(item => <SheetLink key={item.key} item={item} current={current === item.key} onNavigate={() => setMenuOpen(false)} />)}
            </section>)}
          </nav>
          <div className="lk-sheet-foot">
            <span>主题</span>
            <ThemeMenu className="lk-sheet-theme" />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>

    <nav className="lk-tabs" aria-label="主要入口">
      {bottomNav.map(item => <Link key={item.key} href={item.href} className="lk-tab" aria-current={current === item.key ? "page" : undefined}>
        <Icon name={item.icon} /><span>{item.label}</span>
      </Link>)}
      <button type="button" className="lk-tab" aria-current={current && !bottomNav.some(item => item.key === current) ? "page" : undefined} onClick={() => setMenuOpen(true)}>
        <Icon name="menu" /><span>更多</span>
      </button>
    </nav>
  </>;
}
