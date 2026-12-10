import type { MetadataRoute } from "next";
import { readConfig } from "@/server/config";
export const dynamic = "force-dynamic";
export default function robots(): MetadataRoute.Robots {
  const config = readConfig();
  // LIMPID_ALLOW_INDEXING=0: ask every crawler to stay out and do not advertise the sitemap.
  if (!config.allowIndexing) return { rules: [{ userAgent: "*", disallow: "/" }] };
  return { rules: [{ userAgent: "*", allow: "/", disallow: ["/admin", "/api/admin", "/api/auth", "/media"] }], sitemap: `${config.origin}/sitemap.xml` };
}
