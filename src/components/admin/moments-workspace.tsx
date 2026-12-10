"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useMutation } from "@tanstack/react-query";
import * as Dialog from "@radix-ui/react-dialog";
import { apiRequest } from "@/lib/api-client";
import { type MomentData } from "@/lib/management";
import { useUnsaved } from "@/lib/use-unsaved";
import { ImageUpload, draggingFiles, imageFiles, pastedImages } from "@/lib/media-upload";
import { statusLabels } from "./posts-workspace";
import { MediaPicker } from "./media-picker";
import { mediaUrl, type MediaUse } from "@/lib/media";

function date(value: string) {
  return new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(value)).replaceAll("/", ".");
}
const PAGE = 12;
const MAX_IMAGES = 9;

/** A pasted or dropped image while it uploads: its own preview, progress, and retry or cancel. */
function PendingImage({ upload, retry, remove }: { upload: ImageUpload; retry: () => void; remove: () => void }) {
  useSyncExternalStore(upload.subscribe, () => upload.version, () => upload.version);
  const failed = upload.state === "failed";
  return <div className="moment-image-edit moment-image-pending" data-state={upload.state}>
    <img src={upload.preview} width={96} height={96} alt="" />
    <div>
      <span className="moment-image-name">{upload.name}</span>
      {failed
        ? <p className="error" role="alert">上传失败：{upload.error}</p>
        : <div className="upload-progress" role="status"><progress max={100} value={upload.progress} aria-label={`${upload.name} 上传进度`} /><span>{upload.state === "waiting" ? "等待上传…" : upload.state === "processing" ? "处理尺寸…" : `上传 ${upload.progress}%`}</span></div>}
      <div className="moment-image-actions">{failed && <button className="btn-row" onClick={retry}>重试</button>}<button className="text-button quiet" onClick={remove}>{failed ? "移除" : "取消上传"}</button></div>
    </div>
  </div>;
}
export function MomentsWorkspace({ initial }: { initial: MomentData[] }) {
  const [items, setItems] = useState(initial);
  const [selected, setSelected] = useState<MomentData | null>(null);
  const [text, setText] = useState("");
  const [images, setImages] = useState<MediaUse[]>([]);
  const [selectingImages, setSelectingImages] = useState(false);
  const [status, setStatus] = useState("all");
  const [limit, setLimit] = useState(PAGE);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState<{ article: MomentData; action: "publish" | "unpublish" } | null>(null);
  const pendingId = useRef<string | null>(null);
  const actionTrigger = useRef<HTMLButtonElement | null>(null);
  // Pasted or dropped images on their way to the media library; each joins `images` once stored.
  const [uploads, setUploads] = useState<ImageUpload[]>([]);
  const [notice, setNotice] = useState("");
  const [dropping, setDropping] = useState(false);
  const uploadsRef = useRef(uploads);
  uploadsRef.current = uploads;
  useEffect(() => () => { for (const upload of uploadsRef.current) upload.dispose(); }, []);
  const failedUploads = uploads.filter(upload => upload.state === "failed").length;
  const dirty = text !== (selected?.text ?? "") || JSON.stringify(images) !== JSON.stringify(selected?.images ?? []) || uploads.length > 0;
  useUnsaved(dirty);
  async function runUpload(upload: ImageUpload) {
    const running = upload.start();
    setUploads(value => [...value]); // a retry clears the failed state shown in the status line
    const result = await running;
    if (!result) { setUploads(value => [...value]); return; } // failed: re-render to show it; cancelled: already gone
    setUploads(value => value.filter(item => item !== upload));
    setImages(value => value.some(item => item.mediaId === result.id) || value.length >= MAX_IMAGES ? value : [...value, { mediaId: result.id, alt: result.alt, caption: result.caption, source: result.source }]);
    setSaved(false); upload.dispose();
  }
  function addFiles(files: File[]) {
    const room = MAX_IMAGES - images.length - uploads.length;
    if (room <= 0) { setNotice(`每条小记最多 ${MAX_IMAGES} 张图片。`); return; }
    const created = files.slice(0, room).map((file, index) => new ImageUpload(file, index));
    setNotice(files.length > room ? `每条小记最多 ${MAX_IMAGES} 张，已忽略多出的 ${files.length - room} 张。` : "");
    setUploads(value => [...value, ...created]); setSaved(false);
    for (const upload of created) void runUpload(upload);
  }
  function dropUpload(upload: ImageUpload) { upload.dispose(); setUploads(value => value.filter(item => item !== upload)); }
  const save = useMutation({ mutationFn: (input: { moment: MomentData | null; id: string; text: string; images: MediaUse[] }) => input.moment
    ? apiRequest<MomentData>(`/api/admin/moments/${input.id}`, { method: "PUT", body: JSON.stringify({ expectedVersion: input.moment.version, text: input.text, images: input.images }) })
    : apiRequest<MomentData>("/api/admin/moments", { method: "POST", body: JSON.stringify({ id: input.id, text: input.text, images: input.images }) }) });
  const transition = useMutation({ mutationFn: (input: { article: MomentData; action: "publish" | "unpublish" }) => apiRequest<MomentData>(`/api/admin/moments/${input.article.id}/${input.action}`, { method: "POST", body: JSON.stringify({ expectedVersion: input.article.version }) }) });
  function adopt(moment: MomentData) {
    setItems(value => [moment, ...value.filter(item => item.id !== moment.id)]);
    setSelected(moment); setText(moment.text); setImages(moment.images ?? []); setSaved(true); pendingId.current = moment.id;
  }
  function choose(moment: MomentData | null) {
    if (dirty && !window.confirm(uploads.length ? "还有图片正在上传或上传失败，切换后会放弃这些图片和未保存的文字。确定切换？" : "当前文字尚未保存，确定放弃并切换？")) return;
    for (const upload of uploads) upload.dispose();
    setUploads([]); setNotice("");
    setSelected(moment); setText(moment?.text ?? ""); setImages(moment?.images ?? []); setError(""); setSaved(false); pendingId.current = moment?.id ?? null;
  }
  async function saveCurrent(): Promise<MomentData | null> {
    setError(""); setSaved(false);
    try {
      if (selected && !dirty) return selected;
      pendingId.current ??= crypto.randomUUID();
      const result = await save.mutateAsync({ moment: selected, id: pendingId.current, text, images });
      adopt(result); return result;
    } catch (failure) { setError(failure instanceof Error ? failure.message : "保存失败。"); return null; }
  }
  async function prepare(action: "publish" | "unpublish", button: HTMLButtonElement) {
    actionTrigger.current = button; setBusy(true);
    try { const article = await saveCurrent(); if (article) setConfirmation({ article, action }); }
    finally { setBusy(false); }
  }
  async function confirm() {
    if (!confirmation) return;
    setBusy(true); setError("");
    try { adopt(await transition.mutateAsync(confirmation)); setConfirmation(null); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "操作失败。"); setConfirmation(null); }
    finally { setBusy(false); }
  }
  async function reload() {
    if (dirty && !window.confirm("重新加载将替换本地输入，确定继续？")) return;
    setBusy(true); setError("");
    try { const result = await apiRequest<{ items: MomentData[] }>("/api/admin/moments"); setItems(result.items); if (selected) { const current = result.items.find(item => item.id === selected.id); if (current) adopt(current); } }
    catch (failure) { setError(failure instanceof Error ? failure.message : "读取失败。"); }
    finally { setBusy(false); }
  }
  const filtered = items.filter(item => status === "all" || item.status === status);
  const shown = filtered.slice(0, limit);
  const disabled = busy || save.isPending || !!confirmation;
  // Images join the note once stored, so saving and publishing wait for them.
  const waiting = uploads.length > 0;
  const published = !!selected && selected.publicText !== null;
  const imageCount = images.length + uploads.length;
  return <section className="management-workspace"><div className="admin-page-heading"><div><h1>小记</h1><p className="admin-page-description">时间与短文字 · 共 {items.length} 条</p></div></div>
    <div className="moments-management-grid">
      <div className="moment-compose" data-editing={!!selected || undefined} data-dropping={dropping || undefined} data-drop-hint="松开即可添加图片"
        onPaste={event => { const files = pastedImages(event.clipboardData); if (!files.length) return; event.preventDefault(); if (!disabled) addFiles(files); }}
        onDragOver={event => { if (!draggingFiles(event.dataTransfer)) return; event.preventDefault(); event.dataTransfer.dropEffect = disabled ? "none" : "copy"; if (!disabled) setDropping(true); }}
        onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false); }}
        onDrop={event => {
          if (!draggingFiles(event.dataTransfer)) return;
          event.preventDefault(); setDropping(false);
          if (disabled) return;
          const files = imageFiles(event.dataTransfer);
          if (files.length) addFiles(files); else setNotice("只能拖入图片文件。");
        }}>
        {selected
          ? <div className="moment-editing-banner"><span>正在编辑 <time className="mono" dateTime={selected.savedAt}>{date(selected.savedAt)}</time> 的小记<span className="status-badge" data-status={selected.status}>{statusLabels[selected.status]}</span></span><button className="text-button" onClick={() => choose(null)} disabled={disabled}>写新的</button></div>
          : <div className="management-section-heading"><h2>写一条小记</h2><span>新草稿</span></div>}
        <label className="form-field"><span className="sr-only">小记文字</span><textarea aria-label="小记文字" value={text} onChange={event => { setText(event.target.value); setSaved(false); }} disabled={disabled} maxLength={5000} placeholder="留下一点此刻的想法…（可直接粘贴或拖入图片）" /></label>
        <div className="moment-compose-meta"><span>{text.length} / 5000</span><span role="status">{save.isPending ? "保存中…" : failedUploads ? "有图片上传失败" : waiting ? "图片上传中…" : error ? "未确认保存" : saved || (selected && !dirty) ? "已保存" : dirty ? "未保存" : ""}</span></div>
        <div className="moment-images-editor">
          {images.map((image, index) => <div className="moment-image-edit" key={image.mediaId}><img src={mediaUrl(image.mediaId, "thumb")} width={96} height={96} alt={image.alt} /><div><label className="form-field">图片描述<input aria-label={`第${index + 1}张描述`} value={image.alt} maxLength={300} disabled={disabled} onChange={event => setImages(value => value.map(item => item.mediaId === image.mediaId ? { ...item, alt: event.target.value } : item))} /></label><label className="form-field">图注<input aria-label={`第${index + 1}张图注`} value={image.caption} maxLength={500} disabled={disabled} onChange={event => setImages(value => value.map(item => item.mediaId === image.mediaId ? { ...item, caption: event.target.value } : item))} /></label><div className="moment-image-actions"><button className="text-button quiet" aria-label={`上移第${index + 1}张`} disabled={disabled || index === 0} onClick={() => setImages(value => { const next = [...value]; [next[index - 1], next[index]] = [next[index], next[index - 1]]; return next; })}>上移</button><button className="text-button quiet" aria-label={`下移第${index + 1}张`} disabled={disabled || index === images.length - 1} onClick={() => setImages(value => { const next = [...value]; [next[index + 1], next[index]] = [next[index], next[index + 1]]; return next; })}>下移</button><button className="text-button danger" aria-label={`移除第${index + 1}张`} disabled={disabled} onClick={() => setImages(value => value.filter(item => item.mediaId !== image.mediaId))}>移除</button></div></div></div>)}
          {uploads.map(upload => <PendingImage key={upload.preview} upload={upload} retry={() => void runUpload(upload)} remove={() => dropUpload(upload)} />)}
        </div>
        {notice && <p className="moment-image-notice" role="status">{notice}</p>}
        {error && <div className="management-error" role="alert"><p>{error}</p><button className="text-button" onClick={reload} disabled={busy}>重新加载</button></div>}
        <div className="moment-compose-bar">
          <div><button className="btn btn-secondary btn-sm" disabled={disabled || imageCount >= MAX_IMAGES} onClick={() => setSelectingImages(true)}>添加图片</button><span className="muted">{imageCount > 0 ? `${imageCount} / ${MAX_IMAGES}` : "也可粘贴或拖入"}</span></div>
          <div>{published && <button className="text-button danger" disabled={disabled || waiting} onClick={event => void prepare("unpublish", event.currentTarget)}>撤回</button>}<button className="btn btn-secondary" title={waiting ? "图片上传完成后可保存" : undefined} onClick={() => { setBusy(true); void saveCurrent().finally(() => setBusy(false)); }} disabled={disabled || waiting || (!selected && !text.trim() && !images.length)}>保存草稿</button><button className="btn btn-primary" title={waiting ? "图片上传完成后可发布" : undefined} disabled={disabled || waiting || (!text.trim() && !images.length)} onClick={event => void prepare("publish", event.currentTarget)}>发布小记</button></div>
        </div>
        {selected?.publishedAt && <p className="muted moment-public-date">发布时间：{date(selected.publishedAt)}</p>}
      </div>
      <section className="moments-management-list"><div className="management-section-heading"><h2>全部小记</h2><div><select aria-label="小记状态" value={status} onChange={event => { setStatus(event.target.value); setLimit(PAGE); }}><option value="all">全部</option>{Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div></div>
        {shown.map(item => <button className="moment-list-row" key={item.id} aria-pressed={selected?.id === item.id} onClick={() => choose(item)} disabled={disabled}><span className="moment-list-meta"><time dateTime={item.savedAt}>{date(item.savedAt)}</time><span className="status-badge" data-status={item.status}>{statusLabels[item.status]}</span></span><span className="moment-list-text">{item.text || "空草稿"}</span></button>)}
        {!filtered.length && <p className="empty-state">暂无小记。</p>}
        {filtered.length > shown.length && <p className="moment-list-more"><button className="text-button" onClick={() => setLimit(value => value + PAGE)}>显示更多</button><span className="muted">{shown.length} / {filtered.length}</span></p>}
      </section>
    </div>
    <MediaPicker open={selectingImages} onOpenChange={setSelectingImages} gallery={false} onSelect={items => { setImages(value => [...value, ...items.filter(item => !value.some(current => current.mediaId === item.mediaId))].slice(0, MAX_IMAGES - uploads.length)); setSaved(false); }} />
    <Dialog.Root open={!!confirmation} onOpenChange={open => { if (!open && !busy) setConfirmation(null); }}><Dialog.Portal><Dialog.Overlay className="dialog-overlay" /><Dialog.Content className="confirm-dialog" onCloseAutoFocus={event => { event.preventDefault(); actionTrigger.current?.focus(); }}><Dialog.Title>{confirmation?.action === "unpublish" ? "撤回小记" : "发布小记"}</Dialog.Title><Dialog.Description>{confirmation?.action === "unpublish" ? "小记将从公开信息流移除，文字仍保留在后台。" : "发布已保存的文字快照，后续草稿修改不会直接改变公开内容。"}</Dialog.Description><p className="moment-confirm-text">{confirmation?.article.text}</p>{!!confirmation?.article.images.length && <p>{confirmation.article.images.length} 张图片，按保存顺序发布</p>}<div className="dialog-actions"><Dialog.Close asChild><button className="btn btn-secondary" disabled={busy}>取消</button></Dialog.Close><button className={`btn ${confirmation?.action === "unpublish" ? "btn-danger" : "btn-primary"}`} disabled={busy} onClick={confirm}>{busy ? "提交中…" : "确认"}</button></div></Dialog.Content></Dialog.Portal></Dialog.Root>
  </section>;
}
