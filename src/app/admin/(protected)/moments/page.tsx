import { requireAdminPage } from "@/server/auth-page";
import { momentService } from "@/server/moments";
import { MomentsWorkspace } from "@/components/admin/moments-workspace";

export const metadata = { title: "小记管理" };
export default async function MomentsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminPage();
  const { item } = await searchParams;
  return <MomentsWorkspace initial={momentService().listAdmin()} initialItem={typeof item === "string" && item.length <= 120 ? item : null} />;
}
