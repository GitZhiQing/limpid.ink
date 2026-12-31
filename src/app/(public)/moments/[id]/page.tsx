import { notFound } from "next/navigation";
import Link from "next/link";
import { z } from "zod";
import { momentService } from "@/server/moments";
import { AppError } from "@/server/errors";
import { MomentEntry } from "@/components/public/moment-entry";
import { Icon } from "@/components/icon";
async function read(id: string) {
  if (!z.uuid().safeParse(id).success) notFound();
  try { return momentService().getPublic(id); } catch (error) { if (error instanceof AppError && error.status === 404) notFound(); throw error; }
}
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) { const item = await read((await params).id); return { title: "小记", alternates: { canonical: `/moments/${item.id}` } }; }
// The same entry as in the feed, then the way back after a hairline, like the end of an article.
export default async function MomentPage({ params }: { params: Promise<{ id: string }> }) {
  const item = await read((await params).id);
  return <section><h1 className="page-heading">小记</h1>
    <div className="moment-feed"><MomentEntry item={item} /></div>
    <footer className="article-end moment-end"><Link href="/moments" prefetch className="reading-return arrow-link"><Icon name="back" /><span className="arrow-link-label">返回小记</span></Link></footer>
  </section>;
}
