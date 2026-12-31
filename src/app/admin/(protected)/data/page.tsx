import Link from "next/link";
import { requireAdminPage } from "@/server/auth-page";
import { writingStats } from "@/server/writing-stats";
import { WritingCalendar } from "@/components/admin/writing-calendar";
import { visitStats } from "@/server/visit-stats";
import { WebsiteVisits } from "@/components/admin/visit-stats";
import { Icon } from "@/components/icon";
import { PageHeading } from "@/components/admin/admin-page";

export const metadata = { title: "数据" };
export default async function DataPage() {
  const admin = await requireAdminPage();
  const { articles, characters, moments, media, days } = writingStats(admin.user.id);
  return <section className="lk-page lk-data">
    <PageHeading title="数据"><time className="lk-page-date">{days.at(-1)?.day.replaceAll("-", ".")}</time></PageHeading>
    <div className="lk-totals">
      <Link href="/admin/posts">全部文章<Icon name="next" /><strong>{articles.all}</strong><small>{articles.published + articles.changed} 篇已发布 · {articles.draft} 篇草稿</small></Link>
      <div title="按当前文章正文统计">累计字数<strong>{characters.toLocaleString("zh-CN")}</strong></div>
      <Link href="/admin/moments" title="包含仅自己可见的小记">小记<Icon name="next" /><strong>{moments}</strong></Link>
      <Link href="/admin/media" title="不含回收站中的图片">素材<Icon name="next" /><strong>{media}</strong></Link>
    </div>
    <WritingCalendar days={days} />
    <WebsiteVisits stats={visitStats()} />
  </section>;
}
