"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api-client";
import { bytesLabel, mediaUrl, type MediaList, type MediaView } from "@/lib/media";
import { dropZone, usePageImagePaste, useUploadFiles } from "./media-upload-control";
import { MediaViewer } from "./media/viewer";
import { Pager } from "./pager";
import { overviewKey } from "./shell/sidebar";

/* The media page (plan 4.2): a grid of pictures on the paper, nothing else around them. Upload with the
   button, by pasting anywhere on the page or by dropping files on it. A picture opens the viewer, whose
   address is ?item=<id>, so a link or a reload shows the same one. */

type View = Exclude<MediaView, "recycled">;
const PAGE_SIZE = 24; // the media list's page size (server/media.ts)
const stateLabels = { processing: "上传未完成", failed: "上传失败", recycled: "已回收", ready: "" } as const;
const ITEM = "item";
function setItem(value: string | null) {
  const params = new URLSearchParams(window.location.search);
  if (value) params.set(ITEM, value); else params.delete(ITEM);
  const query = params.toString();
  window.history.replaceState(window.history.state, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
}

export function MediaWorkspace({ initial, initialItem }: { initial: MediaList; initialItem: string | null }) {
  const client = useQueryClient();
  const [page, setPage] = useState(1);
  const [view, setView] = useState<View>("all");
  const [keyword, setKeyword] = useState("");
  const [open, setOpen] = useState<string | null>(initialItem);
  const file = useRef<HTMLInputElement>(null);
  const query = useQuery({ queryKey: ["media", "library", page, view, keyword], queryFn: () => apiRequest<MediaList>(`/api/admin/media?page=${page}&view=${view}&q=${encodeURIComponent(keyword)}`), initialData: page === 1 && view === "all" && !keyword ? initial : undefined, placeholderData: previous => previous });
  function refresh() { void client.invalidateQueries({ queryKey: ["media"] }); void client.invalidateQueries({ queryKey: overviewKey }); void client.invalidateQueries({ queryKey: ["trash"] }); }
  const uploader = useUploadFiles(() => { setPage(1); if (view !== "all") setView("all"); refresh(); });
  const [dropping, setDropping] = useState(false);
  usePageImagePaste(files => { if (!open && !document.querySelector("[role=dialog], dialog[open]")) void uploader.files(files); });
  const data = query.data ?? initial;
  const counts = data.counts ?? { all: data.total, unused: 0, recycled: 0 };
  const items = query.data?.items ?? [];
  const index = open ? items.findIndex(item => item.id === open) : -1;
  const share = Math.min(100, Math.round((data.usedBytes / data.quotaBytes) * 1000) / 10);
  useEffect(() => {
    const sync = () => setOpen(new URLSearchParams(window.location.search).get(ITEM));
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  function show(id: string | null) {
    const was = open;
    setOpen(id); setItem(id);
    if (!id && was) requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-media="${CSS.escape(was)}"]`)?.focus());
  }
  const step = index >= 0 && items.length > 1 ? (delta: 1 | -1) => show(items[(index + delta + items.length) % items.length].id) : null;
  const { upload, error, count } = uploader;

  return <section className="lk-page lk-media media-drop-zone" data-dropping={dropping || undefined} data-drop-hint="松开即可上传图片" aria-labelledby="media-title" {...dropZone(uploader, setDropping)} onPaste={undefined}>
    <header className="lk-page-head">
      <h1 id="media-title">素材</h1>
      <div className="lk-media-tools">
        <div className="lk-segments" role="group" aria-label="显示范围">
          {([["all", "全部", counts.all], ["unused", "未被使用", counts.unused]] as const).map(([value, label, total]) => <button key={value} type="button" aria-pressed={view === value} onClick={() => { setView(value); setPage(1); }}>{label}<span>{total}</span></button>)}
        </div>
        <label className="sr-only" htmlFor="media-search">搜索文件名</label>
        <input id="media-search" type="search" placeholder="搜索文件名" value={keyword} onChange={event => { setKeyword(event.target.value); setPage(1); }} />
        <button type="button" className="btn btn-primary btn-sm" disabled={upload.isPending} onClick={() => file.current?.click()}>{upload.isPending ? (count.total > 1 ? `上传第 ${Math.min(count.done + 1, count.total)}/${count.total} 张…` : "上传中…") : "上传"}</button>
        <input ref={file} type="file" accept="image/*" multiple hidden aria-label="上传图片" onChange={event => { void uploader.files(Array.from(event.target.files ?? [])).finally(() => { if (file.current) file.current.value = ""; }); }} />
      </div>
    </header>
    {upload.isPending && <p className="lk-media-progress" role="status"><span className="lk-media-progress-bar" aria-hidden="true"><span style={{ width: `${upload.progress}%` }} /></span>{upload.processing ? "处理派生尺寸…" : `上传 ${upload.progress}%`}</p>}
    {error && <p className="lk-media-error" role="alert">{error}</p>}
    {query.error && <p className="lk-media-error" role="alert">{query.error.message}</p>}
    {items.length > 0 && <ul className="lk-media-grid">{items.map(item => <li key={item.id}>
      <button type="button" className="lk-media-tile" data-media={item.id} aria-current={open === item.id || undefined} aria-label={`查看 ${item.originalName}`} title={item.originalName} onClick={() => show(item.id)}>
        {item.state === "ready" ? <img src={mediaUrl(item.id, "thumb")} alt="" width={320} height={320} loading="lazy" draggable={false} /> : <span className="lk-media-state">{stateLabels[item.state]}</span>}
        {!item.references && <span className="lk-media-unused">未被使用</span>}
      </button>
      <p className="lk-media-name">{item.originalName}</p>
    </li>)}</ul>}
    {!query.isFetching && !items.length && <p className="lk-trash-empty">{view === "unused" ? "所有图片都有地方在用。" : keyword ? "没有匹配的图片。" : <>还没有图片<br /><span>点“上传”，或把图片粘贴、拖到这里。</span></>}</p>}
    <footer className="lk-media-foot">
      {data.pages > 1 && <Pager label="素材分页" page={page} pages={data.pages} go={setPage} />}
      <span className="lk-media-quota" title="原图、派生图、回收站和失败的文件都计入">已用 {bytesLabel(data.usedBytes)} / {bytesLabel(data.quotaBytes)}<span className="quota-bar" aria-hidden="true"><span style={{ width: `${Math.max(share, 1)}%` }} /></span></span>
    </footer>
    {open && <MediaViewer key={open} id={open} listed={items[index] ?? null} position={index >= 0 ? `${(page - 1) * PAGE_SIZE + index + 1} / ${data.total}` : null} step={step} close={() => show(null)} updated={refresh} />}
  </section>;
}
