import { notFound, permanentRedirect } from "next/navigation";
import { ArticleFrame } from "@/components/public/article-frame";
import { ArticleComments } from "@/components/public/article-comments";
import { articleService } from "@/server/articles";
import { AppError } from "@/server/errors";
import { renderMarkdown } from "@/server/markdown";
import { readSettings } from "@/server/settings";

async function read(slug: string) {
  try { return articleService().getPublicPost(slug); }
  catch (error) { if (error instanceof AppError && error.status === 404) notFound(); throw error; }
}
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const result = await read((await params).slug);
  return { title: result.post?.title ?? "文章", alternates: { canonical: `/posts/${result.post?.slug ?? result.redirect}` }, openGraph: result.post ? { type: "article" as const, title: result.post.title, publishedTime: result.post.publishedAt, modifiedTime: result.post.updatedAt } : undefined };
}
export default async function PostPage({ params }: { params: Promise<{ slug: string }> }) {
  const result = await read((await params).slug);
  if (result.redirect) permanentRedirect(`/posts/${result.redirect}`);
  const post = result.post!;
  const { lineBreaks, commentsEnabled } = readSettings().values;
  const rendered = await renderMarkdown(post.markdown, undefined, { wait: true, lineBreaks });
  return <>
    <ArticleFrame {...post} html={rendered.html} toc={rendered.toc} />
    {commentsEnabled && result.commentsEnabled && <ArticleComments key={post.slug} slug={post.slug} />}
  </>;
}
