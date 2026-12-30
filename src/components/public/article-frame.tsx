import { archiveHref } from "@/lib/archive";
import type { TaxonomyItem } from "@/lib/content";
import { fullDay } from "@/lib/date-format";
import type { TocEntry } from "@/lib/toc";
import { ArticleToc } from "./article-toc";
import { IntentLink } from "./links";
import { Prose } from "./prose";
import { ReadingReturn } from "./reading-links";
import { Icon } from "../icon";

// The title opens the page; one muted line of date, category and tags follows. The way back to the
// list sits at the end of the article, where a reader who has finished needs it. Articles with at
// least two h2 sections also get a contents rail (wide screens) or a collapsed list above the title.
export function ArticleFrame({ title, html, publishedAt, updatedAt, category, tags, preview = false, header, update, toc = [] }: {
  title: string; slug?: string; html: string; publishedAt: string | null; updatedAt?: string | null;
  category: TaxonomyItem | null; tags: TaxonomyItem[]; preview?: boolean;
  /** Section headings collected while rendering the article. */
  toc?: TocEntry[];
  /** The editor's preview view puts its editable title and properties here. */
  header?: React.ReactNode;
  update?: (element: HTMLDivElement, html: string) => void;
}) {
  const publishedDay = publishedAt && fullDay(publishedAt);
  const updatedDay = updatedAt && fullDay(updatedAt);
  return <article className="reader">
    {!preview && toc.length > 1 && <ArticleToc items={toc} />}
    {header ?? <header className="article-header">
      <h1 className="article-title">{title || (preview ? "未填写标题" : "")}</h1>
      <p className="article-meta">
        <span className="meta-item">
          {publishedAt ? <time dateTime={publishedAt}>{publishedDay}</time> : "未发布预览"}
          {publishedDay && updatedAt && updatedDay !== publishedDay && <span className="meta-updated">（更新于 <time dateTime={updatedAt}>{updatedDay}</time>）</span>}
        </span>
        {category && <span className="meta-item"><IntentLink href={archiveHref({ category: category.slug })}>{category.name}</IntentLink></span>}
        {!!tags.length && <span className="meta-item meta-tags">{tags.map(tag => <IntentLink key={tag.id} href={archiveHref({ tags: [tag.slug] })}><span className="tag-prefix" aria-hidden="true">#</span>{tag.name}</IntentLink>)}</span>}
      </p>
    </header>}
    <Prose html={html} update={update} />
    {!preview && <footer className="article-end"><ReadingReturn /><a href="#top" className="arrow-link article-top"><span className="arrow-link-label">回到顶部</span><Icon name="arrowUp" /></a></footer>}
  </article>;
}
