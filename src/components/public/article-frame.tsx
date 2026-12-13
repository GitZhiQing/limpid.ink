import { archiveHref } from "@/lib/archive";
import type { TaxonomyItem } from "@/lib/content";
import { IntentLink } from "./links";
import { Prose } from "./prose";
import { ReadingReturn } from "./reading-links";

export function dateLabel(value: string) {
  return new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value)).replaceAll("/", ".");
}

// The title opens the page; one muted line of date, category and tags follows. The way back to the
// list sits at the end of the article, where a reader who has finished needs it.
export function ArticleFrame({ title, html, publishedAt, updatedAt, category, tags, preview = false, header, update }: {
  title: string; slug?: string; html: string; publishedAt: string | null; updatedAt?: string | null;
  category: TaxonomyItem | null; tags: TaxonomyItem[]; preview?: boolean;
  /** The editor's preview view puts its editable title and properties here. */
  header?: React.ReactNode;
  update?: (element: HTMLDivElement, html: string) => void;
}) {
  const updated = updatedAt && publishedAt && dateLabel(updatedAt) !== dateLabel(publishedAt) ? updatedAt : null;
  return <article className="reader">
    {header ?? <header className="article-header">
      <h1 className="article-title">{title || (preview ? "未填写标题" : "")}</h1>
      <p className="article-meta">
        <span className="meta-item">{publishedAt ? <time dateTime={publishedAt}>{dateLabel(publishedAt)}</time> : "未发布预览"}{updated && <span className="meta-updated">（更新于 <time dateTime={updated}>{dateLabel(updated)}</time>）</span>}</span>
        {category && <span className="meta-item"><IntentLink href={archiveHref({ category: category.slug })}>{category.name}</IntentLink></span>}
        {!!tags.length && <span className="meta-item meta-tags">{tags.map(tag => <IntentLink key={tag.id} href={archiveHref({ tags: [tag.slug] })}><span className="tag-prefix" aria-hidden="true">#</span>{tag.name}</IntentLink>)}</span>}
      </p>
    </header>}
    <Prose html={html} update={update} />
    {!preview && <footer className="article-end"><ReadingReturn /></footer>}
  </article>;
}
