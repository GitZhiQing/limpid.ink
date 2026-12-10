import { notFound } from "next/navigation";
import { type SearchParameters } from "@/lib/archive";
import { MomentFeed } from "@/components/public/moment-feed";
import { momentService } from "@/server/moments";
import { AppError } from "@/server/errors";

export const metadata = { title: "小记", alternates: { canonical: "/moments" } };
export default async function MomentsPage({ searchParams }: { searchParams: Promise<SearchParameters> }) {
  const params = await searchParams;
  const cursor = Array.isArray(params.cursor) ? params.cursor[0] : params.cursor ?? "";
  try { return <MomentFeed key={cursor} initial={momentService().listPublic(cursor)} />; }
  catch (error) { if (error instanceof AppError && error.status === 400) notFound(); throw error; }
}
