"use client";

import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api-client";
import { mediaUrl, type MediaInfo, type MediaList, type MediaUse } from "@/lib/media";

/* Choosing images from the library, in a popover (plan 5.3; the moments composer uses it too): recent
   images, a search, and upload. A click chooses that one image; Ctrl/⌘ (or Shift) clicks collect
   several, numbered in order, up to `limit`. Uploading hands the files to `upload`, which shows them
   the way pasting does. */

const SHOWN = 12;
export const asUse = (item: MediaInfo): MediaUse => ({ mediaId: item.id, alt: item.alt, caption: item.caption, source: item.source });

export function ImageChooser({ choose, upload, limit = 9, many, hint }: {
  choose: (items: MediaInfo[]) => void; upload: (files: File[]) => void; limit?: number;
  /** The words on the button that takes several: "插入图组（3 张）", "添加 3 张". */
  many: (count: number) => string;
  hint: string;
}) {
  const [keyword, setKeyword] = useState("");
  const [chosen, setChosen] = useState<MediaInfo[]>([]);
  const file = useRef<HTMLInputElement>(null);
  const query = useQuery({ queryKey: ["media", "choose", keyword], queryFn: () => apiRequest<MediaList>(`/api/admin/media?page=1&q=${encodeURIComponent(keyword.trim())}`), placeholderData: previous => previous });
  const ready = (query.data?.items ?? []).filter(item => item.state === "ready").slice(0, SHOWN);
  function pick(item: MediaInfo, adding: boolean) {
    if (!adding && !chosen.length) { choose([item]); return; }
    setChosen(value => value.some(entry => entry.id === item.id) ? value.filter(entry => entry.id !== item.id) : value.length < limit ? [...value, item] : value);
  }
  return <div className="lk-insert">
    <div className="lk-insert-head">
      <label className="sr-only" htmlFor="insert-image-search">搜索图片</label>
      <input id="insert-image-search" type="search" placeholder="搜索文件名" value={keyword} autoFocus onChange={event => setKeyword(event.target.value)}
        onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing && ready[0]) { event.preventDefault(); choose([ready[0]]); } }} />
      <button type="button" className="lk-quiet-button" onClick={() => file.current?.click()}>上传…</button>
      <input ref={file} type="file" accept="image/*" multiple hidden aria-label="上传图片" onChange={event => {
        const files = Array.from(event.target.files ?? []);
        if (files.length) upload(files);
      }} />
    </div>
    {query.error && <p className="lk-pop-note" role="alert">{query.error.message}</p>}
    {ready.length > 0 && <div className="lk-insert-grid" role="group" aria-label={keyword ? "搜索到的图片" : "最近的图片"}>
      {ready.map(item => {
        const order = chosen.findIndex(entry => entry.id === item.id);
        return <button key={item.id} type="button" className="lk-insert-item" aria-pressed={order >= 0} aria-label={`插入 ${item.originalName}${item.alt ? `（${item.alt}）` : ""}`} title={item.originalName}
          onClick={event => pick(item, event.ctrlKey || event.metaKey || event.shiftKey)}>
          <img src={mediaUrl(item.id, "thumb")} alt="" width={80} height={80} loading="lazy" draggable={false} />
          {order >= 0 && <span className="lk-insert-order" aria-hidden="true">{order + 1}</span>}
        </button>;
      })}
    </div>}
    {query.data && !ready.length && <p className="lk-pop-note">{keyword ? "没有匹配的图片。" : "还没有图片。上传一张，或直接粘贴、拖进来。"}</p>}
    <p className="lk-insert-foot">
      {chosen.length
        ? <><span>已选 {chosen.length} 张</span><button type="button" className="lk-link-button" onClick={() => choose(chosen)}>{chosen.length > 1 ? many(chosen.length) : "插入"}</button><button type="button" className="lk-link-button quiet" onClick={() => setChosen([])}>取消选择</button></>
        : <span>{hint}</span>}
    </p>
  </div>;
}
