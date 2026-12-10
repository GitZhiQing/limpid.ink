import { ReadingLink } from "./reading-links";
import type { PublicPost } from "@/lib/content";
import { dateLabel } from "./article-frame";

export function PostList({ items, useUpdated = false, pinned = false, label }: { items: PublicPost[]; useUpdated?: boolean; pinned?: boolean; label: string }) {
  return <ol className="post-list" aria-label={label}>{items.map(item => {
    const date = useUpdated ? item.updatedAt : item.publishedAt;
    return <li className="post-row" key={item.slug}><time dateTime={date}>{dateLabel(date)}</time><span className="post-heading">{pinned && <span className="pin-label">[置顶]</span>}<ReadingLink className="post-title" slug={item.slug}>{item.title}</ReadingLink></span></li>;
  })}</ol>;
}
