import { Fragment } from "react";
import { ReadingLink } from "./reading-links";
import type { PublicPost } from "@/lib/content";
import { monthDay, yearOf } from "@/lib/date-format";
import { Icon } from "../icon";

/** `eager`: how many rows from the top to fetch as soon as they are visible; the rest wait for intent.
 *  Rows are grouped into consecutive runs of the displayed year, so a hand-made pinned order is kept.
 *  A list can continue the previous list's year: the shared heading is not repeated. `yearCounts`
 *  prints the full matching total for a year, even when the archive paginates that year's rows. */
export function PostList({ items, useUpdated = false, pinned = false, label, eager = 0, previousYear, yearCounts }: { items: PublicPost[]; useUpdated?: boolean; pinned?: boolean; label: string; eager?: number; previousYear?: string; yearCounts?: Record<string, number> }) {
  const rows = items.map((item, index) => {
    const date = useUpdated ? item.updatedAt : item.publishedAt;
    return { item, index, date, year: yearOf(date) };
  });
  const groups: { year: string; rows: typeof rows }[] = [];
  for (const row of rows) {
    const last = groups.at(-1);
    if (last?.year === row.year) last.rows.push(row);
    else groups.push({ year: row.year, rows: [row] });
  }
  const continued = !!groups.length && groups[0].year === previousYear;
  return <ol className="post-list" aria-label={label} data-continued={continued || undefined}>{groups.map((group, groupIndex) => <Fragment key={`${groupIndex}-${group.year}`}>
    {!(groupIndex === 0 && continued) && <li className="post-year-row" role="presentation"><h2 className="post-year">{group.year}{yearCounts ? ` (${yearCounts[group.year] ?? group.rows.length})` : ""}</h2></li>}
    {group.rows.map(({ item, index, date }) => <li className="post-row" key={item.slug}><time dateTime={date}>{monthDay(date)}</time><span className="pin-mark" aria-hidden="true" title={pinned ? "置顶" : undefined}>{pinned && <Icon name="pin" />}</span><span className="post-heading">{pinned && <span className="sr-only">置顶：</span>}<ReadingLink className="post-title" slug={item.slug} eager={index < eager}>{item.title}</ReadingLink></span></li>)}
  </Fragment>)}</ol>;
}
