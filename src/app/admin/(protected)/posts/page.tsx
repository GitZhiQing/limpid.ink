import { requireAdminPage } from "@/server/auth-page";
import { articleService } from "@/server/articles";
import { PostsWorkspace } from "@/components/admin/posts-workspace";

export const metadata = { title: "文章管理" };
export default async function PostsPage() {
  await requireAdminPage();
  return <PostsWorkspace initial={articleService().listAdminArticles()} />;
}
