import { redirect } from "next/navigation";
import { requireAdminPage } from "@/server/auth-page";
import { EmptyPane } from "@/components/admin/posts/empty-pane";

export const metadata = { title: "文章" };
export default async function PostsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminPage();
  // Links from before the recycle bin had its own page.
  if ((await searchParams).view === "recycled") redirect("/admin/trash");
  return <EmptyPane />;
}
