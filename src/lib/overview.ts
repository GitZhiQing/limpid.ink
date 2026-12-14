/** What the admin sidebar shows: how many of each, so pages do not need summary lines of their own. */
export type ArticleCounts = { all: number; draft: number; published: number; changed: number; withdrawn: number };
export type SidebarTerm = { id: string; name: string; slug: string; count: number };
export type AdminOverview = {
  articles: ArticleCounts;
  moments: number;
  media: number;
  trash: number;
  /** Every category, with the live articles whose draft uses it. */
  categories: SidebarTerm[];
  /** The most used tags (by live drafts), and how many tags there are in all. */
  tags: SidebarTerm[];
  tagTotal: number;
};
export const SIDEBAR_TAGS = 5;

/** One entry of the shared recycle bin. */
export type TrashItem = {
  kind: "article" | "moment" | "media";
  id: string;
  version: number;
  title: string;
  /** A short second line: the article's address, the moment's time, or the image's size. */
  detail: string;
  /** When it went into the bin; null when that was not recorded. */
  deletedAt: string | null;
  /** A file purge already committed. Only retrying cleanup is possible. */
  purging?: boolean;
};

// The client sends the exact confirmed snapshot, never a wildcard or a live filter.
export const PURGE_BATCH_SIZE = 100;
export type PurgeResult = { deleted: number; pending: number };
