import { getDatabase, type DatabaseContext } from "./db";
import { adminOverview } from "./overview";
import { fullDay } from "@/lib/admin-format";

/** The site's day is UTC+8 regardless of the server or browser time zone. */
export function writingStats(actorId: string, context: DatabaseContext = getDatabase(), now = new Date()) {
  const { articles, media, moments } = adminOverview(actorId, context);
  const day = 86_400_000;
  const end = Date.parse(fullDay(now).replaceAll(".", "-") + "T00:00:00+08:00") + day;
  const start = end - 365 * day;
  // Compare with the previous revision even if that revision is outside the window. Do not
  // count empty drafts, property-only changes or repeated saves of the same article on one day.
  const rows = context.sqlite.prepare(`
    SELECT day, count(*) AS posts, 0 AS notes FROM (
      SELECT DISTINCT date(r.created_at / 1000, 'unixepoch', '+8 hours') AS day, r.article_id
      FROM article_revisions r JOIN articles a ON a.id = r.article_id
      LEFT JOIN article_revisions p ON p.article_id = r.article_id AND p.number = r.number - 1
      WHERE a.deleted_at IS NULL AND r.created_at >= @start AND r.created_at < @end
        AND (trim(r.title) <> '' OR length(trim(r.markdown, char(9) || char(10) || char(13) || ' ')) > 0)
        AND (p.title IS NOT r.title OR p.markdown IS NOT r.markdown)
    ) GROUP BY day
    UNION ALL
    SELECT date(created_at / 1000, 'unixepoch', '+8 hours'), 0, count(*) FROM moments
    WHERE deleted_at IS NULL AND created_at >= @start AND created_at < @end GROUP BY 1
  `).all({ start, end }) as { day: string; posts: number; notes: number }[];
  const days = Array.from({ length: 365 }, (_, index) => ({ day: fullDay(new Date(start + index * day)).replaceAll(".", "-"), posts: 0, notes: 0 }));
  const byDate = new Map(days.map(item => [item.day, item]));
  for (const row of rows) {
    const item = byDate.get(row.day);
    if (item) { item.posts += row.posts; item.notes += row.notes; }
  }
  const { characters } = context.sqlite.prepare(`SELECT coalesce(sum(length(replace(replace(replace(replace(r.search_text, ' ', ''), char(10), ''), char(13), ''), char(9), ''))), 0) AS characters
    FROM articles a JOIN article_revisions r ON r.id = a.draft_revision_id WHERE a.deleted_at IS NULL`).get() as { characters: number };
  return { articles, characters, media, moments, days };
}
