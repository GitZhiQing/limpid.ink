"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as Dialog from "@radix-ui/react-dialog";
import { apiRequest } from "@/lib/api-client";
import { mediaUrl, mediaUsesSchema, type MediaInfo, type MediaList, type MediaUse, type ImageLayout } from "@/lib/media";
import { draggingFiles, imageFiles, pastedImages, prepareImage, uploadName, useMediaUpload } from "@/lib/media-upload";
import { Pager } from "./pager";

/** Upload a set of files one after another, converting formats the server does not take. */
export function useUploadFiles(uploaded: (item: MediaInfo) => void) {
  const upload = useMediaUpload();
  const [error, setError] = useState("");
  const [count, setCount] = useState({ done: 0, total: 0 });
  async function files(value: File[]) {
    if (!value.length || upload.isPending) return;
    if (value.length > 9) { setError("每次最多上传9张图片，请分批选择。"); return; }
    setError(""); setCount({ done: 0, total: value.length });
    for (const [index, file] of value.entries()) {
      try { uploaded(await upload.mutateAsync(await prepareImage(file, uploadName(file, index)))); setCount({ done: index + 1, total: value.length }); }
      catch (failure) { setError(failure instanceof Error ? failure.message : "上传失败。"); break; }
    }
  }
  return { upload, error, setError, count, files };
}
export type Uploader = ReturnType<typeof useUploadFiles>;

/** Paste and drop handlers that feed images into an uploader; spread them onto a drop zone. */
export function dropZone(uploader: Uploader, setActive: (value: boolean) => void) {
  return {
    onPaste: (event: React.ClipboardEvent) => { const files = pastedImages(event.clipboardData); if (!files.length) return; event.preventDefault(); void uploader.files(files); },
    onDragOver: (event: React.DragEvent) => { if (!draggingFiles(event.dataTransfer)) return; event.preventDefault(); event.dataTransfer.dropEffect = "copy"; setActive(true); },
    onDragLeave: (event: React.DragEvent) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setActive(false); },
    onDrop: (event: React.DragEvent) => {
      if (!draggingFiles(event.dataTransfer)) return;
      event.preventDefault(); setActive(false);
      const files = imageFiles(event.dataTransfer);
      if (files.length) void uploader.files(files); else uploader.setError("只能拖入图片文件。");
    }
  };
}

export function UploadControl({ uploader, primary = false, className = "" }: { uploader: Uploader; primary?: boolean; className?: string }) {
  const { upload, error, count, files } = uploader;
  const input = useRef<HTMLInputElement>(null);
  const batch = count.total > 1 ? `第 ${Math.min(count.done + 1, count.total)}/${count.total} 张 · ` : "";
  return <div className={`media-upload ${className}`.trim()}><label className={`btn ${primary ? "btn-primary" : "btn-secondary"} file-button`}>{upload.isPending ? "上传中…" : "上传图片"}<input ref={input} type="file" accept="image/*" multiple disabled={upload.isPending} aria-label="上传图片" onChange={event => { void files(Array.from(event.target.files ?? [])).finally(() => { if (input.current) input.current.value = ""; }); }} /></label><span className="muted">可直接粘贴或拖入 · 单图 10 MiB</span>
    {upload.isPending && <div className="upload-progress" role="status"><progress max={100} value={upload.progress} aria-label="图片上传进度" /><span>{batch}{upload.processing ? "处理派生尺寸…" : `上传 ${upload.progress}%`}</span></div>}
    {error && <p className="error" role="alert">{error}</p>}
  </div>;
}

/** An image pasted anywhere on the page (not into a text field) goes to `paste`. */
export function usePageImagePaste(paste: (files: File[]) => void) {
  const latest = useRef(paste);
  latest.current = paste;
  useEffect(() => {
    const listener = (event: ClipboardEvent) => {
      const files = pastedImages(event.clipboardData);
      if (!files.length) return;
      event.preventDefault(); latest.current(files);
    };
    document.addEventListener("paste", listener);
    return () => document.removeEventListener("paste", listener);
  }, []);
}
export function MediaPicker({ open, onOpenChange, onSelect, gallery = true }: {
  open: boolean; onOpenChange: (value: boolean) => void;
  onSelect: (items: MediaUse[], layout: ImageLayout | "gallery", columns: 2 | 3) => void; gallery?: boolean;
}) {
  const client = useQueryClient();
  const [page, setPage] = useState(1);
  const [keyword, setKeyword] = useState("");
  const [items, setItems] = useState<(MediaInfo & MediaUse)[]>([]);
  const [layout, setLayout] = useState<ImageLayout | "gallery">("normal");
  const [columns, setColumns] = useState<2 | 3>(2);
  const [dropping, setDropping] = useState(false);
  // The same library as the media page, newest first; only ready images can be chosen.
  const query = useQuery({ queryKey: ["media", "picker", page, keyword], queryFn: () => apiRequest<MediaList>(`/api/admin/media?page=${page}&q=${encodeURIComponent(keyword)}`), enabled: open, placeholderData: previous => previous });
  function choose(item: MediaInfo) {
    setItems(value => value.some(entry => entry.id === item.id) ? value.filter(entry => entry.id !== item.id) : value.length < 9 ? [...value, { ...item, mediaId: item.id }] : value);
  }
  // A new upload is selected straight away (never toggled off if it was already chosen).
  const uploader = useUploadFiles(item => { setItems(value => value.some(entry => entry.id === item.id) || value.length >= 9 ? value : [...value, { ...item, mediaId: item.id }]); setPage(1); setKeyword(""); void client.invalidateQueries({ queryKey: ["media"] }); });
  const ready = query.data?.items.filter(item => item.state === "ready") ?? [];
  const valid = items.length > 0 && mediaUsesSchema.safeParse(items.map(({ mediaId, alt, caption, source }) => ({ mediaId, alt, caption, source }))).success;
  return <Dialog.Root open={open} onOpenChange={onOpenChange}><Dialog.Portal><Dialog.Overlay className="dialog-overlay" /><Dialog.Content className="media-picker-dialog" data-dropping={dropping || undefined} data-drop-hint="松开即可上传并选中" {...dropZone(uploader, setDropping)}>
    <div className="media-dialog-heading"><Dialog.Title>选择图片</Dialog.Title><Dialog.Close asChild><button className="drawer-icon" aria-label="关闭" title="关闭（Esc）"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg></button></Dialog.Close></div>
    <Dialog.Description className="sr-only">上传真实图片，选择后设置本次使用的描述和图注。媒体库默认说明不会改写已有文章。</Dialog.Description>
    <div className="media-picker-body">
      <div className="admin-toolbar media-picker-toolbar">
        <label className="sr-only" htmlFor="picker-search">搜索文件名</label>
        <input id="picker-search" type="search" placeholder="搜索文件名" value={keyword} onChange={event => { setKeyword(event.target.value); setPage(1); }} />
        <UploadControl uploader={uploader} className="in-toolbar" />
      </div>
      {query.error && <p className="error" role="alert">{query.error.message}</p>}
      {query.isPending && <p className="muted" role="status">读取媒体库…</p>}
      <div className="media-library-grid media-picker-grid">{ready.map(item => {
        const order = items.findIndex(entry => entry.id === item.id);
        return <button className="media-card media-picker-item" type="button" key={item.id} aria-label={`选择 ${item.originalName}`} aria-pressed={order >= 0} onClick={() => choose(item)}>
          <span className="media-card-preview"><img src={mediaUrl(item.id, "thumb")} alt={item.alt || item.originalName} width={320} height={320} loading="lazy" />{order >= 0 && <span className="media-pick-order" aria-hidden="true">{order + 1}</span>}</span>
          <span className="media-card-info"><span className="media-card-name">{item.originalName}</span><span className="media-card-meta">{item.width} × {item.height}</span></span>
        </button>;
      })}</div>
      {query.data && !ready.length && <p className="admin-empty-card">{keyword ? "没有匹配的图片。" : "还没有图片。上传、粘贴或拖入一张开始。"}</p>}
      {query.data && query.data.pages > 1 && <div className="media-pager"><Pager page={query.data.page} pages={query.data.pages} go={setPage} label="选择图片分页" /></div>}
      {items.length > 0 && <section className="media-selection" aria-label="已选图片">
        <div className="media-selection-heading"><h3>已选 {items.length} 张 · 本次使用的说明</h3><span>只用于这一处，不会改写媒体库的默认说明</span></div>
        {gallery && <div className="media-layout-options"><label className="form-field">排版<select value={items.length > 1 ? "gallery" : layout} onChange={event => setLayout(event.target.value as ImageLayout | "gallery")}><option value="normal">普通单图</option><option value="portrait">竖图居中</option><option value="screenshot">截图</option><option value="wide">宽图</option><option value="gallery" disabled={items.length < 2}>图组</option></select></label>{items.length > 1 && <label className="form-field">图组列数<select value={columns} onChange={event => setColumns(Number(event.target.value) as 2 | 3)}><option value={2}>两列</option><option value={3}>三列</option></select></label>}</div>}
        {items.map((item, index) => <div className="selected-media" key={item.id}><img src={mediaUrl(item.id, "thumb")} width={80} height={80} alt="" /><div><span className="selected-media-name"><span className="media-pick-order" aria-hidden="true">{index + 1}</span>{item.originalName}</span><div className="selected-media-fields">{(["alt", "caption", "source"] as const).map((field, fieldIndex) => <label className="form-field" key={field}>{["图片描述", "图注", "来源链接"][fieldIndex]}<input value={item[field]} maxLength={field === "alt" ? 300 : 500} placeholder={["给看不到图片的读者", "显示在图片下方，可留空", "https://"][fieldIndex]} onChange={event => setItems(value => value.map(entry => entry.id === item.id ? { ...entry, [field]: event.target.value } : entry))} /></label>)}</div></div><button className="text-button quiet" aria-label={`取消 ${item.originalName}`} onClick={() => setItems(value => value.filter(entry => entry.id !== item.id))}>移除</button></div>)}
      </section>}
    </div>
    <div className="media-picker-footer"><span>{items.length ? `已选 ${items.length} 张，按选择顺序插入${items.length >= 9 ? "（最多 9 张）" : ""}` : "点图片选择，可以多选；也可以直接粘贴或拖入"}</span><div className="media-picker-actions"><Dialog.Close asChild><button className="btn btn-secondary">取消</button></Dialog.Close><button className="btn btn-primary" disabled={!valid} onClick={() => { onSelect(items.map(({ mediaId, alt, caption, source }) => ({ mediaId, alt, caption, source })), items.length > 1 ? "gallery" : layout, columns); setItems([]); onOpenChange(false); }}>插入图片</button></div></div>
  </Dialog.Content></Dialog.Portal></Dialog.Root>;
}
