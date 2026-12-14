"use client";

import { useRef, useState } from "react";
import { mediaUrl } from "@/lib/media";
import type { PublicMoment } from "@/lib/management";
import { ImageViewer, type ImageViewerHandle } from "./image-viewer";

export function MediaGallery({ images }: { images: PublicMoment["images"] }) {
  const viewer = useRef<ImageViewerHandle>(null);
  const [failed, setFailed] = useState<Set<string>>(() => new Set());
  if (!images.length) return null;
  const group = images.length > 1;
  // Four pictures make a 2×2 square rather than a row of three with one left over.
  const columns = images.length === 2 ? "two" : images.length === 4 ? "four" : "three";
  const all = images.map(item => ({ src: mediaUrl(item.mediaId), alt: item.alt, caption: item.caption }));
  return <>
    <div className={group ? `image-grid moment-gallery ${columns}` : "moment-single"}>
      {images.map((item, index) => <figure key={item.mediaId} className="figure" data-image-failed={failed.has(item.mediaId) ? "true" : undefined}>
        <button className="image-trigger" type="button" aria-label={`查看完整图片：${item.alt || "图片"}`} onClick={event => viewer.current?.open(all, index, event.currentTarget)}>
          <img src={mediaUrl(item.mediaId, group ? "thumb" : item.widths.length ? `w${Math.max(...item.widths)}` : undefined)} srcSet={group ? undefined : item.widths.map(width => `${mediaUrl(item.mediaId, `w${width}`)} ${width}w`).join(", ")} sizes="(max-width: 640px) calc(100vw - 64px), 480px" width={group ? 320 : item.width} height={group ? 320 : item.height} alt={item.alt} loading="lazy" decoding="async" onError={() => setFailed(value => new Set([...value, item.mediaId]))} />
        </button>
        {(item.caption || item.source) && <figcaption>{item.caption}{item.source && <>{item.caption && " · "}<a href={item.source}>来源</a></>}</figcaption>}
      </figure>)}
    </div>
    <ImageViewer ref={viewer} />
  </>;
}
