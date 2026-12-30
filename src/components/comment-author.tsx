import { Icon } from "./icon";

function safeWebsite(value: string | null | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password ? value : null;
  } catch { return null; }
}

/** A commenter's name, linked to their optional website. The link is external, nofollow and UGC;
 *  only http(s) URLs are rendered, even if an older row was edited outside the app. */
export function CommentAuthor({ name, website }: { name: string; website?: string | null }) {
  const href = safeWebsite(website);
  return <strong className="comment-author">
    {href ? <a href={href} target="_blank" rel="nofollow ugc noopener noreferrer">{name}<Icon name="external" className="external" /></a> : name}
  </strong>;
}
