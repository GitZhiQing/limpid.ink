import { requireAdminPage } from "@/server/auth-page";
import { listTrash } from "@/server/overview";
import { TrashWorkspace } from "@/components/admin/trash-workspace";

export const metadata = { title: "回收站" };
export default async function TrashPage() {
  const admin = await requireAdminPage();
  return <TrashWorkspace initial={listTrash(admin.user.id)} />;
}
