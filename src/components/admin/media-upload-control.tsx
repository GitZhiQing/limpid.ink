"use client";

import { useEffect, useRef, useState } from "react";
import type { MediaInfo } from "@/lib/media";
import { draggingFiles, imageFiles, pastedImages, prepareImage, uploadName, useMediaUpload } from "@/lib/media-upload";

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
