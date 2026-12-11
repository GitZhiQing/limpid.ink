import { PostList } from "@/components/public/post-list";
import { articleService } from "@/server/articles";
import { readSettings } from "@/server/settings";
import { RestoreReadingScroll } from "@/components/public/reading-links";

export const metadata = { alternates: { canonical: "/" } };
export default function HomePage() {
  const { values } = readSettings();
  const { pinned, recent } = articleService().homePosts(values.homePinnedCount, values.homeRecentCount);
  return <section><h1 className="page-heading">首页</h1>
    {/* The top rows are the likeliest next pages; fetch them as soon as they are visible. */}
    <PostList items={pinned} pinned useUpdated label="置顶文章" eager={3} />
    <PostList items={recent} useUpdated label="最近更新文章" eager={5} />
    {!pinned.length && !recent.length && <p className="empty-state">暂无公开文章。</p>}
    <RestoreReadingScroll />
  </section>;
}
