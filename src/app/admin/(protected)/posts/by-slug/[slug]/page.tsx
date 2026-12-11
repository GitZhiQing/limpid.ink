import { notFound, redirect } from "next/navigation";
import { slugSchema } from "@/lib/content";
import { requireAdminPage } from "@/server/auth-page";
import { articleService } from "@/server/articles";

// "编辑本文" on a public article links here by its address; the editor itself is keyed by article id.
export default async function EditBySlug({ params }: { params: Promise<{ slug: string }> }) {
  await requireAdminPage();
  const slug = slugSchema.safeParse((await params).slug);
  if (!slug.success) notFound();
  const id = articleService().articleIdForSlug(slug.data);
  if (!id) notFound();
  redirect(`/admin/posts/${id}/edit`);
}
