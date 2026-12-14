import { CommentsWorkspace } from "@/components/admin/comments-workspace";
import { requireAdminPage } from "@/server/auth-page";
import { commentService } from "@/server/comments";

export const metadata = { title: "评论" };
export default async function CommentsPage() {
  const admin = await requireAdminPage();
  return <CommentsWorkspace initial={commentService().manage(admin.user.id)} />;
}
