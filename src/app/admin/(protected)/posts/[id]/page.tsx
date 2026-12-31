import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { requireAdminPage } from "@/server/auth-page";
import { articleService } from "@/server/articles";
import { taxonomyOverview } from "@/server/taxonomy";
import { readAbout, readSettings } from "@/server/settings";
import { AppError } from "@/server/errors";
import { ArticleEditor } from "@/components/admin/article-editor";
import { EDITOR_SPLIT_COOKIE, EDITOR_VIEW_COOKIE, normalizeEditorSplit, normalizeEditorView } from "@/lib/editor-view";

export const metadata = { title: "写作" };
export default async function ArticlePage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdminPage();
  const { id: segment } = await params;
  const jar = await cookies();
  const initialView = normalizeEditorView(jar.get(EDITOR_VIEW_COOKIE)?.value);
  const initialSplit = normalizeEditorSplit(jar.get(EDITOR_SPLIT_COOKIE)?.value);
  if (segment === "about") {
    return <ArticleEditor key="about" about={readAbout()} initialLineBreaks={readSettings().values.lineBreaks} initialView={initialView} initialSplit={initialSplit} />;
  }
  const id = z.uuid().safeParse(segment);
  if (!id.success) notFound();
  let article;
  try { article = articleService().getAdminArticle(id.data); }
  catch (error) { if (error instanceof AppError && error.status === 404) notFound(); throw error; }
  // A recycled article is read-only until restored, which happens in the recycle bin.
  if (article.deletedAt) redirect("/admin/trash");
  // key: another article is a fresh editor, never the previous one's state with new props.
  return <ArticleEditor key={article.id} initial={article} initialTaxonomy={taxonomyOverview()} initialLineBreaks={readSettings().values.lineBreaks} initialView={initialView} initialSplit={initialSplit} />;
}
