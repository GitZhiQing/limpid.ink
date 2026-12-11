import { notFound } from "next/navigation";
import Link from "next/link";
import { z } from "zod";
import { momentService } from "@/server/moments";
import { AppError } from "@/server/errors";
import { MediaGallery } from "@/components/public/media-gallery";
async function read(id: string) {
  if (!z.uuid().safeParse(id).success) notFound();
  try { return momentService().getPublic(id); } catch (error) { if (error instanceof AppError && error.status === 404) notFound(); throw error; }
}
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) { const item = await read((await params).id); return { title: "小记", alternates: { canonical: `/moments/${item.id}` } }; }
export default async function MomentPage({ params }: { params: Promise<{ id: string }> }) {
  const item = await read((await params).id);
  return <section><h1 className="page-heading">小记</h1><article className="moment" id={`moment-${item.id}`}><time className="mono muted" dateTime={item.publishedAt}>{new Date(item.publishedAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false })}</time>{item.text && <p>{item.text}</p>}<MediaGallery images={item.images} /></article><p className="home-more"><Link href="/moments" prefetch>返回小记</Link></p></section>;
}
