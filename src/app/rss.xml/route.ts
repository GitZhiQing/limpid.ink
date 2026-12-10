import { rssFeed } from "@/server/public-output";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET() { return new Response(await rssFeed(), { headers: { "Content-Type": "application/rss+xml; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } }); }
