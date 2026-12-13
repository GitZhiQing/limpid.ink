"use client";

import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { EditorView } from "@codemirror/view";
import { EditorSelection } from "@codemirror/state";
import { apiRequest } from "@/lib/api-client";
import { galleryColumns, imagesMarkdown, mediaUrl, type MediaInfo, type MediaList } from "@/lib/media";
import { AnchoredPopover } from "../ui/popover";
import { insertImages } from "./markdown-commands";
import { uploadAtCaret } from "./image-uploads";

/* Inserting an image no longer opens a dialog (plan 5.3): `/图片` opens this popover at the caret.
   Recent images, a search, and upload. A click inserts that image; Ctrl/⌘ (or Shift) clicks collect
   several into a gallery. Uploads go through the same card as pasting, at the caret. */

const SHOWN = 12, GALLERY = 9;

function Picker({ view, at, close }: { view: EditorView; at: number; close: () => void }) {
  const [keyword, setKeyword] = useState("");
  const [chosen, setChosen] = useState<MediaInfo[]>([]);
  const file = useRef<HTMLInputElement>(null);
  const query = useQuery({ queryKey: ["media", "insert", keyword], queryFn: () => apiRequest<MediaList>(`/api/admin/media?page=1&q=${encodeURIComponent(keyword.trim())}`), placeholderData: previous => previous });
  const ready = (query.data?.items ?? []).filter(item => item.state === "ready").slice(0, SHOWN);
  function insert(items: MediaInfo[]) {
    const uses = items.map(item => ({ mediaId: item.id, alt: item.alt, caption: item.caption, source: item.source }));
    insertImages(view, imagesMarkdown(uses, uses.length > 1 ? "gallery" : "normal", galleryColumns(uses.length)), EditorSelection.cursor(Math.min(at, view.state.doc.length)));
    close();
  }
  function pick(item: MediaInfo, adding: boolean) {
    if (!adding && !chosen.length) { insert([item]); return; }
    setChosen(value => value.some(entry => entry.id === item.id) ? value.filter(entry => entry.id !== item.id) : value.length < GALLERY ? [...value, item] : value);
  }
  return <div className="lk-insert">
    <div className="lk-insert-head">
      <label className="sr-only" htmlFor="insert-image-search">搜索图片</label>
      <input id="insert-image-search" type="search" placeholder="搜索文件名" value={keyword} autoFocus onChange={event => setKeyword(event.target.value)}
        onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing && ready[0]) { event.preventDefault(); insert([ready[0]]); } }} />
      <button type="button" className="lk-quiet-button" onClick={() => file.current?.click()}>上传…</button>
      <input ref={file} type="file" accept="image/*" multiple hidden aria-label="上传图片" onChange={event => {
        const files = Array.from(event.target.files ?? []);
        if (!files.length) return;
        view.dispatch({ selection: EditorSelection.cursor(Math.min(at, view.state.doc.length)) });
        close(); uploadAtCaret(view, files);
      }} />
    </div>
    {query.error && <p className="lk-pop-note" role="alert">{query.error.message}</p>}
    {ready.length > 0 && <div className="lk-insert-grid" role="group" aria-label={keyword ? "搜索到的图片" : "最近的图片"}>
      {ready.map(item => {
        const order = chosen.findIndex(entry => entry.id === item.id);
        return <button key={item.id} type="button" className="lk-insert-item" aria-pressed={order >= 0} aria-label={`插入 ${item.alt || item.originalName}`} title={item.originalName}
          onClick={event => pick(item, event.ctrlKey || event.metaKey || event.shiftKey)}>
          <img src={mediaUrl(item.id, "thumb")} alt="" width={80} height={80} loading="lazy" draggable={false} />
          {order >= 0 && <span className="lk-insert-order" aria-hidden="true">{order + 1}</span>}
        </button>;
      })}
    </div>}
    {query.data && !ready.length && <p className="lk-pop-note">{keyword ? "没有匹配的图片。" : "还没有图片。上传一张，或直接粘贴、拖进正文。"}</p>}
    <p className="lk-insert-foot">
      {chosen.length
        ? <><span>已选 {chosen.length} 张</span><button type="button" className="lk-link-button" onClick={() => insert(chosen)}>{chosen.length > 1 ? `插入图组（${chosen.length} 张）` : "插入"}</button><button type="button" className="lk-link-button quiet" onClick={() => setChosen([])}>取消选择</button></>
        : <span>点一张插入，按住 Ctrl 多选成图组；也可以直接粘贴或拖进正文</span>}
    </p>
  </div>;
}

export function ImageInsert({ view, at, onClose }: { view: EditorView | null; at: number | null; onClose: () => void }) {
  if (!view) return null;
  const anchor = () => {
    const coords = at === null ? null : view.coordsAtPos(Math.min(at, view.state.doc.length));
    return coords ? new DOMRect(coords.left, coords.top, 1, coords.bottom - coords.top) : new DOMRect();
  };
  return <AnchoredPopover open={at !== null} onOpenChange={open => { if (!open) onClose(); }} closed={() => view.focus()} label="插入图片" className="lk-insert-pop" anchor={anchor} within={view.scrollDOM}>
    {at !== null && <Picker view={view} at={at} close={onClose} />}
  </AnchoredPopover>;
}
