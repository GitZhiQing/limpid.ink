import { requireAdminPage } from "@/server/auth-page";
import { momentService } from "@/server/moments";
import { MomentsWorkspace } from "@/components/admin/moments-workspace";

export const metadata = { title: "小记" };
export default async function MomentsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminPage();
  const { item } = await searchParams;
  // ?item=<id> (search, media references, the recycle bin) opens the timeline at that moment.
  const focusId = typeof item === "string" && /^[0-9a-f-]{36}$/.test(item) ? item : null;
  return <MomentsWorkspace initial={momentService().listAdmin({ through: focusId ?? undefined })} summary={momentService().summary()} focusId={focusId} />;
}
