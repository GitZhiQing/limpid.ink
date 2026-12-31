import type { IconName } from "@/components/icon";

export type NavKey = "posts" | "moments" | "comments" | "media" | "taxonomy" | "trash" | "data" | "settings";

export type NavItem = {
  key: NavKey;
  label: string;
  href: string;
  icon: IconName;
  keywords: string[];
  match: (pathname: string) => boolean;
};

const under = (prefix: string) => (pathname: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);

/** One source of truth for the rail, the mobile sheet, the bottom tabs and the command menu. */
export const navItems: Record<NavKey, NavItem> = {
  posts: {
    key: "posts", label: "文章", href: "/admin/posts", icon: "posts", keywords: ["wenzhang", "posts", "articles"],
    match: under("/admin/posts")
  },
  moments: {
    key: "moments", label: "小记", href: "/admin/moments", icon: "moments", keywords: ["xiaoji", "moments", "notes"],
    match: under("/admin/moments")
  },
  comments: {
    key: "comments", label: "评论", href: "/admin/comments", icon: "comments", keywords: ["pinglun", "comments", "回复"],
    match: under("/admin/comments")
  },
  media: {
    key: "media", label: "素材", href: "/admin/media", icon: "media", keywords: ["sucai", "meiti", "tupian", "media", "images"],
    match: under("/admin/media")
  },
  taxonomy: {
    key: "taxonomy", label: "分类与标签", href: "/admin/categories", icon: "tags", keywords: ["fenlei", "biaoqian", "categories", "tags"],
    match: pathname => under("/admin/categories")(pathname) || under("/admin/tags")(pathname) || under("/admin/taxonomy")(pathname)
  },
  trash: {
    key: "trash", label: "回收站", href: "/admin/trash", icon: "trash", keywords: ["huishouzhan", "trash", "recycled"],
    match: under("/admin/trash")
  },
  data: {
    key: "data", label: "数据", href: "/admin/data", icon: "data", keywords: ["shuju", "tongji", "data", "activity", "数据", "统计"],
    match: under("/admin/data")
  },
  settings: {
    key: "settings", label: "设置", href: "/admin/settings", icon: "settings", keywords: ["shezhi", "settings", "zhandian", "zhanming", "设置"],
    match: pathname => under("/admin/settings")(pathname) || under("/admin/account")(pathname)
  }
};

export const primaryNav: NavItem[] = [navItems.posts, navItems.moments, navItems.data];
export const contentNav: NavItem[] = [navItems.comments, navItems.taxonomy, navItems.media, navItems.trash];
export const siteNav: NavItem[] = [navItems.settings];
export const navGroups = [
  { label: "内容", items: contentNav },
  { label: "站点", items: siteNav }
];
export const allNav: NavItem[] = [...primaryNav, ...contentNav, ...siteNav];
export const bottomNav: NavItem[] = [navItems.posts, navItems.moments, navItems.comments, navItems.media];

export function navKeyForPath(pathname: string): NavKey | null {
  return allNav.find(item => item.match(pathname))?.key ?? null;
}

/** Sections of the settings workspace; also used by the command menu and legacy redirects. */
export const settingsSections = [
  { key: "site", label: "站点", href: "/admin/settings#settings-site", title: "站点设置" },
  { key: "writing", label: "写作与首页", href: "/admin/settings#settings-writing", title: "写作与首页" },
  { key: "agent", label: "Agent Skills", href: "/admin/settings#settings-agent", title: "Agent Skills" },
  { key: "backup", label: "备份与导出", href: "/admin/settings#settings-backup", title: "备份与导出" },
  { key: "account", label: "账号与安全", href: "/admin/settings#settings-account", title: "账号与安全" }
] as const;

export type SettingsSection = typeof settingsSections[number]["key"];
export const isSettingsSection = (value: string): value is SettingsSection => settingsSections.some(section => section.key === value);
