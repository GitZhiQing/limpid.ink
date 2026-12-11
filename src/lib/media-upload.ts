"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { MAX_UPLOAD_BYTES, type MediaInfo } from "./media";
import { ApiError } from "./api-client";

const DIRECT_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const EXTENSION_TYPES: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif" };
const IMAGE_NAME = /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif|tiff?)$/i;
const MAX_PIXELS = 40_000_000;
const extensionOf = (name: string) => name.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() ?? "";

/** Image files carried by a paste or a drop. Files without a MIME type are recognised by extension. */
export function imageFiles(data: DataTransfer | null): File[] {
  if (!data) return [];
  const files = data.files.length ? Array.from(data.files) : Array.from(data.items).filter(item => item.kind === "file").map(item => item.getAsFile()).filter((file): file is File => !!file);
  return files.filter(file => file.type.startsWith("image/") || (!file.type && IMAGE_NAME.test(file.name)));
}
// Files that came from a paste, wherever they are pasted. The upload says so and the server stores them
// as WebP (see mediaService().upload); dropped and chosen files keep their format.
const pasted = new WeakSet<File>();
/** Images to upload from a paste. When the clipboard also carries text (Word, Excel, web pages), the
 *  text wins: those apps add a rendered picture of the selection that the writer did not mean to paste.
 *  A copied file whose only text is its own name (Finder, some file managers) still counts as an image. */
export function pastedImages(data: DataTransfer | null): File[] {
  const files = imageFiles(data);
  if (!files.length) return [];
  const text = data?.getData("text/plain").trim() ?? "";
  const images = !text || files.some(file => file.name && text.endsWith(file.name)) ? files : [];
  for (const file of images) pasted.add(file);
  return images;
}
/** Whether a drag carries files, checked before the drop when file contents are not readable yet. */
export function draggingFiles(data: DataTransfer | null | undefined) {
  return !!data && Array.from(data.types).includes("Files");
}

// Screenshots arrive as "image.png"; give them a name that is findable in the media library.
const pad = (value: number) => String(value).padStart(2, "0");
export function uploadName(file: File, index = 0, now = new Date()) {
  if (file.name && !/^image\.[a-z0-9]+$/i.test(file.name)) return file.name;
  const extension = extensionOf(file.name) || file.type.split("/")[1] || "png";
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `粘贴图片-${stamp}${index ? `-${index + 1}` : ""}.${extension === "jpeg" ? "jpg" : extension}`;
}

async function encode(bitmap: ImageBitmap, type: string, quality: number) {
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width; canvas.height = bitmap.height;
  const context = canvas.getContext("2d");
  if (!context) return null;
  // JPEG has no transparency; paint white so transparent screenshots do not turn black.
  if (type === "image/jpeg") { context.fillStyle = "#fff"; context.fillRect(0, 0, canvas.width, canvas.height); }
  context.drawImage(bitmap, 0, 0);
  return new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, quality));
}
const withExtension = (name: string, extension: string) => `${name.replace(/\.[a-z0-9]+$/i, "")}.${extension}`;

/** Make a file the server accepts: JPEG, PNG or WebP of at most 10 MiB. Other formats the browser can
 *  read (AVIF, BMP, HEIC in Safari…) and oversized images are re-encoded, preferring WebP. */
export async function prepareImage(file: File, name = file.name): Promise<File> {
  const prepared = await prepare(file, name);
  if (pasted.has(file)) pasted.add(prepared);
  return prepared;
}
async function prepare(file: File, name: string): Promise<File> {
  const type = file.type || EXTENSION_TYPES[extensionOf(file.name)] || "";
  if (type === "image/gif") throw new ApiError(400, `「${name}」是 GIF，暂不支持动图。请转为 JPEG、PNG 或 WebP 后再上传。`);
  if (!file.size) throw new ApiError(400, `「${name}」是空文件。`);
  if (DIRECT_TYPES.has(type) && file.size <= MAX_UPLOAD_BYTES) return name === file.name && type === file.type ? file : new File([file], name, { type });
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file); }
  catch { throw new ApiError(400, `浏览器无法读取「${name}」的格式，请先转为 JPEG、PNG 或 WebP。`); }
  try {
    if (bitmap.width * bitmap.height > MAX_PIXELS) throw new ApiError(413, `「${name}」像素过多（超过 4000 万），请缩小后再上传。`);
    for (const [target, quality, extension] of [["image/webp", 0.9, "webp"], ["image/jpeg", 0.9, "jpg"], ["image/jpeg", 0.8, "jpg"]] as const) {
      const blob = await encode(bitmap, target, quality);
      // Browsers without a WebP encoder silently return PNG; move on to JPEG in that case.
      if (blob && blob.type === target && blob.size <= MAX_UPLOAD_BYTES) return new File([blob], withExtension(name, extension), { type: target });
    }
    throw new ApiError(413, `「${name}」压缩后仍超过 10 MiB，请缩小后再上传。`);
  } finally { bitmap.close(); }
}

/** One upload request with progress. `processing` turns true once the bytes are sent and the server is
 *  deriving sizes. Reusing an `id` for the same bytes makes a retried upload idempotent. */
export function sendImage(file: File, options: { id?: string; signal?: AbortSignal; onProgress?: (percent: number, processing: boolean) => void } = {}) {
  return new Promise<MediaInfo>((resolve, reject) => {
    if (!file.size || file.size > MAX_UPLOAD_BYTES) { reject(new ApiError(413, "单张图片最多10MiB。")); return; }
    if (options.signal?.aborted) { reject(new ApiError(0, "上传已取消。")); return; }
    const request = new XMLHttpRequest();
    request.open("POST", "/api/admin/media"); request.withCredentials = true;
    request.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    request.setRequestHeader("X-Upload-Id", options.id ?? crypto.randomUUID());
    request.setRequestHeader("X-File-Name", encodeURIComponent(file.name));
    request.setRequestHeader("X-Upload-Source", pasted.has(file) ? "paste" : "file");
    request.upload.onprogress = event => { if (event.lengthComputable) options.onProgress?.(Math.round(event.loaded / event.total * 100), false); };
    request.upload.onload = () => options.onProgress?.(100, true);
    request.onerror = () => reject(new ApiError(0, "上传连接中断，请重试。未确认成功的图片不会插入正文。"));
    request.onabort = () => reject(new ApiError(0, "上传已取消。"));
    request.onload = () => {
      try {
        const value = JSON.parse(request.responseText);
        if (request.status < 200 || request.status >= 300) reject(new ApiError(request.status, value.error?.message ?? "上传失败。"));
        else resolve(value as MediaInfo);
      } catch { reject(new ApiError(500, "上传响应异常，尚未确认成功。")); }
    };
    options.signal?.addEventListener("abort", () => request.abort(), { once: true });
    request.send(file);
  });
}

// The server takes two transfers at a time. Pasted and dropped images go through one queue, so a burst
// of pastes waits its turn instead of failing with "busy".
let tail: Promise<unknown> = Promise.resolve();
export function queueUpload<T>(task: () => Promise<T>): Promise<T> {
  const run = tail.then(task, task);
  tail = run.catch(() => undefined);
  return run;
}

export type UploadState = "waiting" | "uploading" | "processing" | "done" | "failed";
/** One pasted or dropped image on its way to the media library. Observable (subscribe/version) so both
 *  React and CodeMirror widgets can show its progress without re-creating anything. */
export class ImageUpload {
  readonly name: string;
  readonly preview: string;
  state: UploadState = "waiting";
  progress = 0;
  error = "";
  result: MediaInfo | null = null;
  version = 0;
  private id = crypto.randomUUID();
  private prepared: File | null = null;
  private controller: AbortController | null = null;
  private listeners = new Set<() => void>();
  constructor(readonly file: File, index = 0) {
    this.name = uploadName(file, index);
    this.preview = URL.createObjectURL(file);
  }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private set(patch: Partial<Pick<ImageUpload, "state" | "progress" | "error" | "result">>) {
    Object.assign(this, patch); this.version++;
    for (const listener of this.listeners) listener();
  }
  /** Upload (or retry). Resolves with the stored media, or null when it failed or was cancelled. */
  start(): Promise<MediaInfo | null> {
    const controller = new AbortController(); this.controller = controller;
    this.set({ state: "waiting", progress: 0, error: "" });
    return queueUpload(async () => {
      if (controller.signal.aborted) return null;
      try {
        this.prepared ??= await prepareImage(this.file, this.name);
        if (controller.signal.aborted) return null;
        this.set({ state: "uploading" });
        const result = await sendImage(this.prepared, { id: this.id, signal: controller.signal, onProgress: (progress, processing) => this.set({ progress, state: processing ? "processing" : "uploading" }) });
        this.set({ state: "done", progress: 100, result });
        return result;
      } catch (failure) {
        if (controller.signal.aborted) return null;
        // A dropped connection keeps the id, so a retry of a stored image is recognised; a refusal does not.
        if (!(failure instanceof ApiError) || failure.status !== 0) this.id = crypto.randomUUID();
        this.set({ state: "failed", error: failure instanceof Error ? failure.message : "上传失败。" });
        return null;
      }
    });
  }
  cancel() { this.controller?.abort(); }
  dispose() { this.cancel(); URL.revokeObjectURL(this.preview); this.listeners.clear(); }
}

/** Dropping a file anywhere else on the page must not make the browser open it and leave the editor.
 *  Drop zones call preventDefault first; anything they did not take is refused here. */
export function useFileDropGuard() {
  useEffect(() => {
    const over = (event: DragEvent) => {
      if (event.defaultPrevented || !draggingFiles(event.dataTransfer)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
    };
    const drop = (event: DragEvent) => { if (draggingFiles(event.dataTransfer)) event.preventDefault(); };
    window.addEventListener("dragover", over); window.addEventListener("drop", drop);
    return () => { window.removeEventListener("dragover", over); window.removeEventListener("drop", drop); };
  }, []);
}

export function useMediaUpload() {
  const [progress, setProgress] = useState(0);
  const [processing, setProcessing] = useState(false);
  const ids = useRef(new WeakMap<File, string>());
  const connection = useRef<AbortController | null>(null);
  useEffect(() => () => connection.current?.abort(), []);
  const mutation = useMutation({ mutationFn: async (file: File) => {
    let id = ids.current.get(file); if (!id) { id = crypto.randomUUID(); ids.current.set(file, id); }
    const controller = new AbortController(); connection.current = controller;
    setProgress(0); setProcessing(false);
    try {
      const item = await sendImage(file, { id, signal: controller.signal, onProgress: (percent, busy) => { setProgress(percent); setProcessing(busy); } });
      setProgress(100); return item;
    } catch (failure) {
      // A refused upload frees its id; a dropped connection keeps it so a retry is recognised.
      if (failure instanceof ApiError && failure.status >= 300) ids.current.delete(file);
      throw failure;
    } finally { setProcessing(false); connection.current = null; }
  } });
  return { ...mutation, progress, processing };
}
