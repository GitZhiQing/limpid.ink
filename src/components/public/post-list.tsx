import { ReadingLink } from "./reading-links";
import type { PublicPost } from "@/lib/content";
import { dateLabel } from "./article-frame";

/** `eager`: how many rows from the top to fetch as soon as they are visible; the rest wait for intent. */
export function PostList({ items, useUpdated = false, pinned = false, label, eager = 0 }: { items: PublicPost[]; useUpdated?: boolean; pinned?: boolean; label: string; eager?: number }) {
  return <ol className="post-list" aria-label={label}>{items.map((item, index) => {
    const date = useUpdated ? item.updatedAt : item.publishedAt;
    return <li className="post-row" key={item.slug}><time dateTime={date}>{dateLabel(date)}</time><span className="post-heading">{pinned && <span className="pin-label">[置顶]</span>}<ReadingLink className="post-title" slug={item.slug} eager={index < eager}>{item.title}</ReadingLink></span></li>;
  })}</ol>;
}
