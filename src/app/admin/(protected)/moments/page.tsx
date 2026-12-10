import { requireAdminPage } from "@/server/auth-page";
import { momentService } from "@/server/moments";
import { MomentsWorkspace } from "@/components/admin/moments-workspace";

export const metadata = { title: "小记管理" };
export default async function MomentsPage() {
  await requireAdminPage();
  return <MomentsWorkspace initial={momentService().listAdmin()} />;
}
