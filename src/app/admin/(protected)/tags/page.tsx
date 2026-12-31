import { requireAdminPage } from "@/server/auth-page";
import { taxonomyOverview } from "@/server/taxonomy";
import { TagsWorkspace } from "@/components/admin/tags-workspace";

export const metadata = { title: "标签" };
export default async function TagsPage() {
  await requireAdminPage();
  return <TagsWorkspace initial={taxonomyOverview()} />;
}
