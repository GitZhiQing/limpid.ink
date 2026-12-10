import type { MetadataRoute } from "next";
import { publicSitemap } from "@/server/public-output";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export default function sitemap(): MetadataRoute.Sitemap { return publicSitemap(); }
