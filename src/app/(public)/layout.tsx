import type { Metadata } from "next";
import Link from "next/link";
import { Navigation } from "@/components/public/navigation";
import { OwnerBar } from "@/components/public/owner-bar";
import { PageViewTracker } from "@/components/public/page-view-tracker";
import { ReaderScroll } from "@/components/public/reader-scroll";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { readSettings } from "@/server/settings";
import { readConfig } from "@/server/config";
import { publicRobots } from "@/server/public-robots";
import { ownerVisit } from "@/server/auth-page";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export function generateMetadata(): Metadata {
  const { values } = readSettings();
  return { metadataBase: new URL(readConfig().origin), title: { default: values.title, template: `%s · ${values.title}` }, description: values.description, alternates: { types: { "application/rss+xml": "/rss.xml" } }, robots: publicRobots() };
}
export default async function PublicLayout({ children }: { children: React.ReactNode }) {
  const { values } = readSettings();
  const owner = await ownerVisit();
  return <div className="sheet">{owner && <OwnerBar />}<header className="site-header"><div className="header-inner">
    <div className="brand"><Link href="/" prefetch className="brand-name">{values.title}</Link></div>
    <div className="header-end"><Navigation /><ThemeToggle /></div>
  </div></header><ReaderScroll><main className="reader-main" id="main-content">{children}</main></ReaderScroll>
    {values.pageViews && <PageViewTracker />}
  </div>;
}
