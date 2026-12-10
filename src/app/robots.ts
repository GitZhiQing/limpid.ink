import type { MetadataRoute } from "next";
import { readConfig } from "@/server/config";
export const dynamic = "force-dynamic";
export default function robots(): MetadataRoute.Robots { return { rules: [{ userAgent: "*", allow: "/", disallow: ["/admin", "/api/admin", "/api/auth", "/media"] }], sitemap: `${readConfig().origin}/sitemap.xml` }; }
