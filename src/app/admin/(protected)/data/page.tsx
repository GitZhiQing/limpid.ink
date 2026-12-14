import Link from "next/link";
import { requireAdminPage } from "@/server/auth-page";
import { writingStats } from "@/server/writing-stats";
import { WritingCalendar } from "@/components/admin/writing-calendar";
import { visitStats } from "@/server/visit-stats";
import { WebsiteVisits } from "@/components/admin/visit-stats";
import { Icon } from "@/components/icon";

export const metadata = { title: "数据" };
export default async function DataPage() {
  const admin = await requireAdminPage();
  const { articles, characters, moments, media, days } = writingStats(admin.user.id);
  return <section className="lk-page lk-data">
    <header className="lk-page-head"><h1>数据</h1><time>{days.at(-1)?.day.replaceAll("-", ".")}</time></header>
    <div className="lk-totals">
      <Link href="/admin/posts">全部文章<Icon name="next" /><strong>{articles.all}</strong><small>{articles.published + articles.changed} 篇已发布 · {articles.draft} 篇草稿</small></Link>
      <div>累计字数<strong>{characters.toLocaleString("zh-CN")}</strong><small>按当前文章正文统计</small></div>
      <Link href="/admin/moments">小记<Icon name="next" /><strong>{moments}</strong><small>包含仅自己可见的小记</small></Link>
      <Link href="/admin/media">素材<Icon name="next" /><strong>{media}</strong><small>不含回收站中的图片</small></Link>
    </div>
    <WritingCalendar days={days} />
    <WebsiteVisits stats={visitStats()} />
  </section>;
}
