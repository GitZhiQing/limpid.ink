import { ReadingLink } from "./reading-links";
import type { PublicPost } from "@/lib/content";
import { fullDay } from "@/lib/date-format";
import { Icon } from "../icon";

/** `eager`: how many rows from the top to fetch as soon as they are visible; the rest wait for intent. */
export function PostList({ items, useUpdated = false, pinned = false, label, eager = 0 }: { items: PublicPost[]; useUpdated?: boolean; pinned?: boolean; label: string; eager?: number }) {
  return <ol className="post-list" aria-label={label}>{items.map((item, index) => {
    const date = useUpdated ? item.updatedAt : item.publishedAt;
    return <li className="post-row" key={item.slug}><time dateTime={date}>{fullDay(date)}</time><span className="pin-mark" aria-hidden="true" title={pinned ? "置顶" : undefined}>{pinned && <Icon name="pin" />}</span><span className="post-heading">{pinned && <span className="sr-only">置顶：</span>}<ReadingLink className="post-title" slug={item.slug} eager={index < eager}>{item.title}</ReadingLink></span></li>;
  })}</ol>;
}
