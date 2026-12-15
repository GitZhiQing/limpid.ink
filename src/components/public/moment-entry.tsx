import { fullDateTime } from "@/lib/date-format";
import type { PublicMoment } from "@/lib/management";
import { IntentLink, LinkLabel } from "./links";
import { MediaGallery } from "./media-gallery";

/** One moment on the timeline: its dot (drawn by CSS), the time, the text and the pictures.
 *  In the feed the time links to the moment's own page; on that page it is plain text. */
export function MomentEntry({ item, linked = false }: { item: PublicMoment; linked?: boolean }) {
  const label = fullDateTime(item.publishedAt);
  const time = <time dateTime={item.publishedAt}>{label}</time>;
  return <article className="moment" id={`moment-${item.id}`} tabIndex={-1} aria-label={`小记 ${label}`}>
    {linked ? <IntentLink className="moment-time" href={`/moments/${item.id}`}><LinkLabel>{time}</LinkLabel></IntentLink> : <span className="moment-time">{time}</span>}
    {item.text && <p>{item.text}</p>}
    <MediaGallery images={item.images ?? []} />
  </article>;
}
