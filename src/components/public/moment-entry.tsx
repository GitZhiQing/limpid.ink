import type { PublicMoment } from "@/lib/management";
import { IntentLink, LinkLabel } from "./links";
import { MediaGallery } from "./media-gallery";

const format = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
/** "2026.12.11 10:42" in Beijing time, the same on the feed and on a moment's own page. */
export function momentLabel(value: string) {
  return format.format(new Date(value)).replaceAll("/", ".");
}

/** One moment on the timeline: its dot (drawn by CSS), the time, the text and the pictures.
 *  In the feed the time links to the moment's own page; on that page it is plain text. */
export function MomentEntry({ item, linked = false }: { item: PublicMoment; linked?: boolean }) {
  const label = momentLabel(item.publishedAt);
  const time = <time dateTime={item.publishedAt}>{label}</time>;
  return <article className="moment" id={`moment-${item.id}`} tabIndex={-1} aria-label={`小记 ${label}`}>
    {linked ? <IntentLink className="moment-time" href={`/moments/${item.id}`}><LinkLabel>{time}</LinkLabel></IntentLink> : <span className="moment-time">{time}</span>}
    {item.text && <p>{item.text}</p>}
    <MediaGallery images={item.images ?? []} />
  </article>;
}
