"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Icon } from "@/components/icon";
import type { UndoToken } from "@/lib/undo";
import { useToast } from "./ui/toast";
import { BulkBar, useBulkSelection } from "./ui/bulk-selection";
import { apiRequest } from "@/lib/api-client";
import { bytesLabel, mediaUrl, type MediaInfo, type MediaList, type MediaView } from "@/lib/media";
import { dropZone, usePageImagePaste, useUploadFiles } from "./media-upload-control";
import { MediaViewer } from "./media/viewer";
import { Pager } from "./pager";
import { overviewKey } from "./shell/new-article";
import { PageHeading } from "./admin-page";

/* The media page: a grid of pictures on the paper, nothing else around them. Upload with the
   button, by pasting anywhere on the page or by dropping files on it. A picture opens the viewer, whose
   address is ?item=<id>, so a link or a reload shows the same one. */

type View = Exclude<MediaView, "recycled">;
const PAGE_SIZE = 24; // the media list's page size (server/media.ts)
const stateLabels = { processing: "上传未完成", failed: "上传失败", recycled: "已回收", purging: "等待清理", ready: "" } as const;
const selectable = (item: MediaInfo) => !item.references && item.state !== "purging" && item.state !== "recycled";
const selectionKey = (item: MediaInfo) => `${item.id}:${item.version}`;
const protectedHint = "仍有引用，请打开图片查看使用位置。草稿、历史版本和回收站中的内容也会占用图片。";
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
  const toast = useToast();
  const items = query.data?.items ?? [];
  const eligible = items.filter(selectable);
  const selection = useBulkSelection(eligible, selectionKey);
  async function refresh() {
    await Promise.all([["media"], overviewKey, ["trash"]].map(queryKey => client.invalidateQueries({ queryKey })));
  }
  const recycle = useMutation({
    mutationFn: (images: MediaInfo[]) => apiRequest<{ count: number; undo: UndoToken }>("/api/admin/media", {
      method: "DELETE", body: JSON.stringify({ items: images.map(({ id, version }) => ({ id, expectedVersion: version })) })
    }),
    onSuccess: async (result, images) => {
      selection.close();
      await refresh();
      const what = images.length === 1 ? images[0].originalName : `${result.count} 张图片`;
      toast.show({ message: `${what} 已移到回收站`, undo: result.undo, after: refresh });
    },
    onError: async error => {
      await refresh();
      toast.show({ message: error.message, tone: "error" });
    }
  });
  const locked = query.isPlaceholderData || recycle.isPending;
  const uploader = useUploadFiles(() => { selection.close(); setPage(1); if (view !== "all") setView("all"); void refresh(); });
  const [dropping, setDropping] = useState(false);
  usePageImagePaste(files => { if (!open && !document.querySelector("[role=dialog], dialog[open]")) void uploader.files(files); });
  const data = query.data ?? initial;
  const counts = data.counts ?? { all: data.total, unused: 0, recycled: 0 };
  useEffect(() => {
    if (!query.isPlaceholderData && data.page < page) setPage(data.page);
  }, [page, data.page, query.isPlaceholderData]);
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
    <PageHeading title="素材" id="media-title">
      <button type="button" className="btn btn-primary btn-sm" disabled={upload.isPending} onClick={() => file.current?.click()}>{upload.isPending ? (count.total > 1 ? `上传第 ${Math.min(count.done + 1, count.total)}/${count.total} 张…` : "上传中…") : "上传"}</button>
      <input ref={file} type="file" accept="image/*" multiple hidden aria-label="上传图片" onChange={event => { void uploader.files(Array.from(event.target.files ?? [])).finally(() => { if (file.current) file.current.value = ""; }); }} />
    </PageHeading>
    <div className="lk-media-toolbar">
      <div className="lk-segments" role="group" aria-label="显示范围">
        {([["all", "全部", counts.all], ["unused", "未被使用", counts.unused]] as const).map(([value, label, total]) => <button key={value} type="button" aria-pressed={view === value} onClick={() => { selection.close(); setView(value); setPage(1); }}>{label}<span>{total}</span></button>)}
      </div>
      {(items.length > 0 || selection.active) && <button type="button" className="lk-quiet-button" disabled={locked}
        aria-pressed={selection.active} onClick={selection.active ? selection.close : selection.start}>{selection.active ? "取消选择" : "批量选择"}</button>}
      <label className="sr-only" htmlFor="media-search">搜索文件名</label>
      <div className="lk-media-search"><input id="media-search" type="search" placeholder="搜索文件名" value={keyword} onChange={event => { selection.close(); setKeyword(event.target.value); setPage(1); }} /></div>
    </div>
    {upload.isPending && <p className="lk-media-progress" role="status"><span className="lk-media-progress-bar" aria-hidden="true"><span style={{ width: `${upload.progress}%` }} /></span>{upload.processing ? "处理派生尺寸…" : `上传 ${upload.progress}%`}</p>}
    {error && <p className="lk-media-error" role="alert">{error}</p>}
    {query.error && <p className="lk-inline-error" role="alert">{query.error.message}<button type="button" className="lk-quiet-button" disabled={query.isFetching} onClick={() => void query.refetch()}>{query.isFetching ? "重试中…" : "重试"}</button></p>}
    {selection.active && <>
      <BulkBar selection={selection} available={eligible.length} label="全选本页" action="移到回收站" busy={locked} onAction={() => recycle.mutate(selection.selected)} />
      {items.some(item => item.references > 0) && <p className="lk-bulk-note">在用的图片不能回收，包括草稿、历史版本和回收站中的引用。退出批量选择后点图片可查看引用位置。</p>}
    </>}
    {items.length > 0 && <ul className="lk-media-grid">{items.map(item => {
      const allowed = selectable(item);
      return <li key={item.id}>
        <button type="button" className="lk-media-tile" data-media={item.id} aria-current={open === item.id || undefined}
          role={selection.active ? "checkbox" : undefined} aria-checked={selection.active ? selection.checked(item) : undefined}
          aria-label={`${selection.active ? "选择" : "查看"} ${item.originalName}`} title={selection.active && !allowed ? protectedHint : item.originalName}
          disabled={locked || (selection.active && !allowed)} onClick={() => selection.active ? selection.toggle(item) : show(item.id)}>
          {item.state === "ready" ? <img src={mediaUrl(item.id, "thumb")} alt="" width={320} height={320} loading="lazy" draggable={false} /> : <span className="lk-media-state">{stateLabels[item.state]}</span>}
          {selection.active && allowed && <span className="lk-media-mark" aria-hidden="true" />}
          {!item.references ? <span className="lk-media-unused">未被使用</span> : selection.active && <span className="lk-media-unused">在用</span>}
        </button>
        <div className="lk-media-caption">
          <p className="lk-media-name" title={item.originalName}>{item.originalName}</p>
          {!selection.active && <button type="button" className="lk-icon-button lk-media-remove" aria-label={`移到回收站 ${item.originalName}`}
            title={allowed ? "移到回收站" : protectedHint} disabled={locked || !allowed} onClick={() => recycle.mutate([item])}><Icon name="trash" /></button>}
        </div>
      </li>;
    })}</ul>}
    {!query.isFetching && !query.error && !items.length && <p className="lk-trash-empty">{view === "unused" ? "所有图片都有地方在用。" : keyword ? "没有匹配的图片。" : <>还没有图片<br /><span>点“上传”，或把图片粘贴、拖到这里。</span></>}</p>}
    <footer className="lk-media-foot">
      {data.pages > 1 && <Pager label="素材分页" page={data.page} pages={data.pages} disabled={locked} go={next => { selection.close(); setPage(next); }} />}
      <span className="lk-media-quota" title="原图、派生图、回收站和失败的文件都计入">已用 {bytesLabel(data.usedBytes)} / {bytesLabel(data.quotaBytes)}<span className="quota-bar" aria-hidden="true"><span style={{ width: `${Math.max(share, 1)}%` }} /></span></span>
    </footer>
    {open && <MediaViewer key={open} id={open} listed={items[index] ?? null} position={index >= 0 ? `${(page - 1) * PAGE_SIZE + index + 1} / ${data.total}` : null} step={step} close={() => show(null)} updated={refresh} />}
  </section>;
}
