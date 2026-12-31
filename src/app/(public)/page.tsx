import type { Metadata } from "next";
import { PostList } from "@/components/public/post-list";
import { articleService } from "@/server/articles";
import { readSettings } from "@/server/settings";
import { shownDate } from "@/lib/home";
import { yearOf } from "@/lib/date-format";
import { RestoreReadingScroll } from "@/components/public/reading-links";

// The home tab carries the site name alone; inner pages use the "页面 · 站名" template.
export function generateMetadata(): Metadata {
  return { title: { absolute: readSettings().values.title }, alternates: { canonical: "/" } };
}
export default function HomePage() {
  const { values } = readSettings();
  const { pinned, recent } = articleService().homePosts({ recentLimit: values.homeRecentCount, order: values.homeOrder, pinnedOrder: values.homePinnedOrder, pinnedIds: values.homePinnedIds });
  // Each list shows the date it is sorted by; pinned articles in a hand-made order show the rest's.
  const pinnedDate = shownDate(values.homePinnedOrder, values.homeOrder);
  const lastPinned = pinned.at(-1);
  const pinnedYear = lastPinned && yearOf(pinnedDate === "updated" ? lastPinned.updatedAt : lastPinned.publishedAt);
  return <section><h1 className="page-heading">首页</h1>
    {/* The top rows are the likeliest next pages; fetch them as soon as they are visible. */}
    <PostList items={pinned} pinned useUpdated={pinnedDate === "updated"} label="置顶文章" eager={3} />
    <PostList items={recent} useUpdated={values.homeOrder === "updated"} label={values.homeOrder === "updated" ? "最近更新文章" : "最近发布文章"} eager={5} previousYear={pinnedYear} />
    {!pinned.length && !recent.length && <p className="empty-state">暂无公开文章。</p>}
    <RestoreReadingScroll />
  </section>;
}
