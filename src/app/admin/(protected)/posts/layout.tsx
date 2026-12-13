import { requireAdminPage } from "@/server/auth-page";
import { articleService } from "@/server/articles";
import { ArticleList } from "@/components/admin/posts/article-list";

// The article list sits beside whatever is open (the editor, or the empty pane), so switching articles
// keeps it in place: a layout keeps its state across navigations below it.
export default async function PostsLayout({ children }: { children: React.ReactNode }) {
  await requireAdminPage();
  return <div className="lk-posts">
    <ArticleList initial={articleService().listAdminArticles()} />
    <div className="lk-posts-main">{children}</div>
  </div>;
}
