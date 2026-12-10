import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { requireAdminPage } from "@/server/auth-page";
import { articleService } from "@/server/articles";
import { listTaxonomy } from "@/server/taxonomy";
import { AppError } from "@/server/errors";
import { ArticleEditor } from "@/components/admin/article-editor";

export const metadata = { title: "Markdown 编辑" };
export default async function EditPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdminPage();
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  let article;
  try { article = articleService().getAdminArticle(id.data); }
  catch (error) { if (error instanceof AppError && error.status === 404) notFound(); throw error; }
  // A recycled article is read-only until restored; send the owner to the recycle bin instead.
  if (article.deletedAt) redirect("/admin/posts?view=recycled");
  return <ArticleEditor initial={article} initialTaxonomy={listTaxonomy()} />;
}
