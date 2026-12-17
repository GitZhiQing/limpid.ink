import { z } from "zod";
import { localDay } from "@/lib/date-format";
import { slugSchema } from "@/lib/content";
import { getDatabase, type DatabaseContext } from "./db";

// Called only on a transition, inside the settings transaction. Both end dates are inclusive.
export function setViewRecording(context: DatabaseContext, enabled: boolean, now = new Date()) {
  if (enabled) {
    context.sqlite.prepare(`INSERT INTO page_view_periods (start_day) VALUES (?)
      ON CONFLICT(start_day) DO UPDATE SET end_day = NULL`).run(localDay(now));
  } else {
    context.sqlite.prepare("UPDATE page_view_periods SET end_day = ? WHERE end_day IS NULL").run(localDay(now));
  }
}

const viewSchema = z.union([
  z.strictObject({ type: z.enum(["home", "archive", "moments", "about"]) }),
  z.strictObject({ type: z.literal("article"), slug: slugSchema }),
  z.strictObject({ type: z.literal("moment"), id: z.uuid() })
]);

export type Visitor = "reader" | "owner";

// The browser supplies neither a counter, a date nor its visitor kind. Recheck visibility
// and the switch in the same statement that increments the counter, including for stale browser tabs.
export function recordView(input: unknown, visitor: Visitor, context = getDatabase(), now = new Date()) {
  const page = viewSchema.parse(input);
  const source = page.type === "article"
    ? "SELECT id FROM articles WHERE slug = @key AND published_revision_id IS NOT NULL AND deleted_at IS NULL"
    : page.type === "moment"
      ? "SELECT id FROM moments WHERE id = @key AND visibility = 'public' AND deleted_at IS NULL"
      : "SELECT @key AS id";
  context.sqlite.prepare(`INSERT INTO page_views_daily (day, page_type, page_id, visitor, views)
    SELECT @day, @type, id, @visitor, 1 FROM (${source})
    WHERE EXISTS (SELECT 1 FROM page_view_periods WHERE end_day IS NULL AND start_day <= @day)
    ON CONFLICT(day, page_type, page_id, visitor) DO UPDATE SET views = views + 1`).run({
    day: localDay(now), type: page.type, visitor,
    key: page.type === "article" ? page.slug : page.type === "moment" ? page.id : page.type
  });
}

type Popular = { slug: string; title: string; views: number };
type Day = { day: string; total: number | null; articles: number; owner: number | null; popular: Popular[] };
export type VisitStats = {
  enabled: boolean; started: string | null; days: Day[]; popular: Record<7 | 30, Popular[]>;
};

export function visitStats(context = getDatabase(), now = new Date()): VisitStats {
  const { sqlite } = context;
  const periods = sqlite.prepare("SELECT start_day AS start, end_day AS end FROM page_view_periods ORDER BY start_day").all() as { start: string; end: string | null }[];
  const result: VisitStats = { enabled: periods.some(p => !p.end), started: periods[0]?.start ?? null, days: [], popular: { 7: [], 30: [] } };
  if (!result.started) return result;
  const days = result.days;
  for (let offset = 29; offset >= 0; offset--) {
    const day = localDay(new Date(now.getTime() - offset * 86_400_000));
    const tracked = periods.some(p => p.start <= day && (!p.end || day <= p.end));
    days.push({ day, total: tracked ? 0 : null, articles: 0, owner: tracked ? 0 : null, popular: [] });
  }
  const byDate = new Map(days.map(day => [day.day, day]));
  const from = days[0].day, today = days[29].day;
  const counts = sqlite.prepare(`SELECT day,
    SUM(CASE WHEN visitor = 'reader' THEN views ELSE 0 END) AS total,
    SUM(CASE WHEN visitor = 'reader' AND page_type = 'article' THEN views ELSE 0 END) AS articles,
    SUM(CASE WHEN visitor = 'owner' THEN views ELSE 0 END) AS owner
    FROM page_views_daily WHERE day BETWEEN ? AND ? GROUP BY day`).all(from, today) as Pick<Day, "day" | "total" | "articles" | "owner">[];
  for (const row of counts) {
    const day = byDate.get(row.day)!;
    if (day.total !== null) Object.assign(day, row);
  }

  // Rank each window independently: an article can win the month without winning any day.
  // Keep historical totals after withdrawal but only link to current public revisions.
  const rows = sqlite.prepare(`WITH daily AS (
      SELECT day, page_id, views FROM page_views_daily
      WHERE day BETWEEN @from AND @today AND page_type = 'article' AND visitor = 'reader'
    ), buckets AS (
      SELECT * FROM daily UNION ALL
      SELECT '7', page_id, SUM(views) FROM daily WHERE day >= @week GROUP BY page_id UNION ALL
      SELECT '30', page_id, SUM(views) FROM daily GROUP BY page_id
    ), ranked AS (
      SELECT b.day, b.views, a.slug, a.published_revision_id AS revision,
        ROW_NUMBER() OVER (PARTITION BY b.day ORDER BY b.views DESC, b.page_id) AS position
      FROM buckets b JOIN articles a ON a.id = b.page_id
      WHERE a.published_revision_id IS NOT NULL AND a.deleted_at IS NULL
    ) SELECT ranked.day, ranked.views, ranked.slug, r.title FROM ranked
      JOIN article_revisions r ON r.id = ranked.revision WHERE position <= 5 ORDER BY ranked.day, position`)
    .all({ from, today, week: days[23].day }) as (Popular & { day: string })[];
  for (const { day, ...article } of rows) {
    if (day === "7" || day === "30") result.popular[day].push(article);
    else byDate.get(day)!.popular.push(article);
  }
  return result;
}
