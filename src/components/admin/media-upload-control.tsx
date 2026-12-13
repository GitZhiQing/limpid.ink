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
