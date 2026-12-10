import { requireAdminPage } from "@/server/auth-page";
import { managedTaxonomy } from "@/server/taxonomy";
import { TaxonomyWorkspace } from "@/components/admin/taxonomy-workspace";

export const metadata = { title: "分类标签管理" };
export default async function TaxonomyPage() {
  await requireAdminPage();
  return <TaxonomyWorkspace initial={managedTaxonomy()} />;
}
