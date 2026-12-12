"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { LogoutButton } from "./logout-button";
import { useCommandMenu } from "./command-menu";

const groups = [
  { label: "写作", links: [["/admin/posts", "文章"], ["/admin/moments", "小记"], ["/admin/media", "媒体"], ["/admin/taxonomy", "分类标签"]] },
  { label: "站点", links: [["/admin/settings", "设置"], ["/admin/account", "账号"], ["/admin/maintenance", "维护"]] }
] as const;

function Brand() {
  return <div className="admin-brand-lockup"><Link href="/admin/posts" className="admin-brand">Limpid.Ink</Link><span className="admin-brand-note">后台</span></div>;
}
function SearchButton() {
  const menu = useCommandMenu();
  const [shortcut, setShortcut] = useState("Ctrl K");
  useEffect(() => { if (/Mac|iPhone|iPad/.test(navigator.platform)) setShortcut("⌘K"); }, []);
  if (!menu) return null;
  return <button type="button" className="admin-nav-link admin-nav-search" onClick={menu.open}>搜索<kbd className="admin-nav-shortcut">{shortcut}</kbd></button>;
}
function NavigationBody({ path }: { path: string }) {
  return <>
    <SearchButton />
    <nav className="admin-nav" aria-label="后台导航">{groups.map(group => <div className="admin-nav-group" key={group.label} role="group" aria-label={group.label}>
      <p className="admin-nav-label" aria-hidden="true">{group.label}</p>
      {group.links.map(([href, text]) => <Link key={href} href={href} className="admin-nav-link" aria-current={path.startsWith(href) ? "page" : undefined}>{text}</Link>)}
    </div>)}</nav>
    <div className="admin-nav-foot">
      <Link href="/" className="admin-nav-link" target="_blank" rel="noopener">查看博客<span className="admin-nav-external" aria-hidden="true">↗</span></Link>
      <LogoutButton />
    </div>
  </>;
}

// Desktop: a fixed left sidebar. Narrow screens: a slim top bar whose menu opens the same links in a drawer.
// The article editor hides this shell entirely and supplies its own top bar.
export function AdminNavigation() {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [path]);
  return <header className="admin-header">
    <Brand />
    <div className="admin-sidebar-body"><NavigationBody path={path} /></div>
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild><button className="text-button quiet admin-menu-button" aria-label="打开后台菜单"><span className="admin-menu-icon" aria-hidden="true" />菜单</button></Dialog.Trigger>
      <Dialog.Portal><Dialog.Overlay className="dialog-overlay" /><Dialog.Content className="admin-drawer" aria-describedby={undefined}>
        <div className="admin-drawer-head"><Brand /><Dialog.Close asChild><button className="text-button quiet">关闭</button></Dialog.Close></div>
        <Dialog.Title className="sr-only">后台菜单</Dialog.Title>
        <NavigationBody path={path} />
      </Dialog.Content></Dialog.Portal>
    </Dialog.Root>
  </header>;
}
