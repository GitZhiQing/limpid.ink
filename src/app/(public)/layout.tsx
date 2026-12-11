import type { Metadata } from "next";
import Link from "next/link";
import { Navigation } from "@/components/public/navigation";
import { readSettings } from "@/server/settings";
import { readConfig } from "@/server/config";
import { publicRobots } from "@/server/public-robots";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export function generateMetadata(): Metadata {
  const { values } = readSettings();
  return { metadataBase: new URL(readConfig().origin), title: { default: `${values.title} · ${values.subtitle}`, template: `%s · ${values.title}` }, description: values.description, alternates: { types: { "application/rss+xml": "/rss.xml" } }, robots: publicRobots() };
}
export default function PublicLayout({ children }: { children: React.ReactNode }) {
  const { values } = readSettings();
  return <div className="sheet"><header className="site-header"><div className="header-inner">
    <div className="brand"><Link href="/" prefetch className="brand-name">{values.title}</Link><span className="brand-description">{values.subtitle}</span></div>
    <Navigation />
  </div></header><main className="reader-main" id="main-content">{children}</main></div>;
}
