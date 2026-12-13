import { requireAdminPage } from "@/server/auth-page";
import { taxonomyOverview } from "@/server/taxonomy";
import { TaxonomyWorkspace } from "@/components/admin/taxonomy-workspace";

export const metadata = { title: "分类标签管理" };
export default async function TaxonomyPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminPage();
  const { item } = await searchParams;
  return <TaxonomyWorkspace initial={taxonomyOverview()} initialItem={typeof item === "string" && item.length <= 120 ? item : null} />;
}
