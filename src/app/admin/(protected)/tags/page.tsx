import { requireAdminPage } from "@/server/auth-page";
import { taxonomyOverview } from "@/server/taxonomy";
import { TagsWorkspace } from "@/components/admin/tags-workspace";

export const metadata = { title: "标签" };
export default async function TagsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminPage();
  const { item } = await searchParams;
  return <TagsWorkspace initial={taxonomyOverview()} initialItem={typeof item === "string" && item.length <= 120 ? item : null} />;
}
