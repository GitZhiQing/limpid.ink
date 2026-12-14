import { requireAdminPage } from "@/server/auth-page";
import { taxonomyOverview } from "@/server/taxonomy";
import { CategoriesWorkspace } from "@/components/admin/shell/sidebar-categories";

export const metadata = { title: "分类" };
export default async function CategoriesPage() {
  await requireAdminPage();
  return <CategoriesWorkspace initial={taxonomyOverview()} />;
}
