import { parseArchive, type SearchParameters } from "@/lib/archive";
import { articleService } from "@/server/articles";
import { ArchiveWorkspace } from "@/components/public/archive-workspace";
import { publicRobots } from "@/server/public-robots";

export async function generateMetadata({ searchParams }: { searchParams: Promise<SearchParameters> }) {
  const filters = parseArchive(await searchParams);
  const filtered = !!filters.q || !!filters.category || filters.tags.length > 0 || !!filters.month || filters.page > 1;
  return { title: "归档", alternates: { canonical: "/archive" }, robots: publicRobots(filtered ? { index: false, follow: true } : undefined) };
}
export default async function ArchivePage({ searchParams }: { searchParams: Promise<SearchParameters> }) {
  const filters = parseArchive(await searchParams);
  const service = articleService();
  return <ArchiveWorkspace initial={service.listPublicPosts(filters)} initialFilters={filters} taxonomy={service.publicTaxonomy()} />;
}
