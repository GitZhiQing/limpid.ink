import { requireAdminPage } from "@/server/auth-page";
import { articleService } from "@/server/articles";
import { PostsWorkspace } from "@/components/admin/posts-workspace";

export const metadata = { title: "文章管理" };
export default async function PostsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminPage();
  const query = await searchParams;
  // ?item=… reopens the drawer that was open (a reload or a shared link); ?view=recycled the recycle bin.
  const item = typeof query.item === "string" && query.item.length <= 120 ? query.item : null;
  return <PostsWorkspace initial={articleService().listAdminArticles()} initialItem={item} initialView={query.view === "recycled" ? "recycled" : null} />;
}
