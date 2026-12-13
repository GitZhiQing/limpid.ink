"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useMutation } from "@tanstack/react-query";
import * as Dialog from "@radix-ui/react-dialog";
import { apiRequest } from "@/lib/api-client";
import { type MomentData } from "@/lib/management";
import { useUnsaved } from "@/lib/use-unsaved";
import { ImageUpload, draggingFiles, imageFiles, pastedImages } from "@/lib/media-upload";
import { statusLabels } from "@/lib/admin-format";
import { Pager } from "./pager";
import { overviewKey } from "./shell/sidebar";
import { useQueryClient } from "@tanstack/react-query";
import { MediaPicker } from "./media-picker";
import { mediaUrl, type MediaUse } from "@/lib/media";
import { OpenButton, PaneHead, PaneSection, SplitView, useSelection, type Selection } from "./ui/detail-pane";
import { Card, FilterChips, PageHeading, Toolbar } from "./admin-page";

function date(value: string) {
  return new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(value)).replaceAll("/", ".");
}
const PER_PAGE = 50;
const MAX_IMAGES = 9;
type Status = MomentData["status"];
const NEW = "moment:new";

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

export function MomentsWorkspace({ initial, initialItem }: { initial: MomentData[]; initialItem: string | null }) {
  const client = useQueryClient();
  const [items, setStoredItems] = useState(initial);
  const setItems: typeof setStoredItems = value => { setStoredItems(value); void client.invalidateQueries({ queryKey: overviewKey }); };
  const [status, setStatus] = useState<"all" | Status>("all");
  const [page, setPage] = useState(1);
  const pastedRef = useRef<File[]>([]);
  const filtered = items.filter(item => status === "all" || item.status === status);
  const pages = Math.max(1, Math.ceil(filtered.length / PER_PAGE));
  const current = Math.min(page, pages);
  const shown = filtered.slice((current - 1) * PER_PAGE, current * PER_PAGE);
  const counts = items.reduce((total, item) => ({ ...total, [item.status]: (total[item.status] ?? 0) + 1 }), {} as Partial<Record<Status, number>>);
  const drawer = useSelection(initialItem, shown.map(item => `moment:${item.id}`));
  const row = drawer.row;
  const openKey = drawer.open;
  const selected = openKey?.startsWith("moment:") && openKey !== NEW ? items.find(item => `moment:${item.id}` === openKey) ?? null : null;
  const composing = openKey === NEW || !!selected;
  // A new moment keeps its drawer (and any confirmation in it) when its first save gives it an id.
  const born = useRef<string | null>(null);
  if (openKey === NEW) born.current = null;
  const drawerKey = selected && born.current === selected.id ? "new" : selected?.id ?? "new";
  // An image pasted anywhere on the page (outside a field) starts a new moment with it.
  useEffect(() => {
    const paste = (event: ClipboardEvent) => {
      if (composing || document.querySelector("[role=dialog]") || (event.target as Element | null)?.closest("input, textarea")) return;
      const files = pastedImages(event.clipboardData);
      if (!files.length) return;
      event.preventDefault(); pastedRef.current = files; drawer.show(NEW);
    };
    document.addEventListener("paste", paste);
    return () => document.removeEventListener("paste", paste);
  }, [composing, drawer]);
  function adopt(moment: MomentData, created: boolean) {
    if (created) born.current = moment.id;
    setItems(value => [moment, ...value.filter(item => item.id !== moment.id)]);
  }

  const list = <>
    <PageHeading title="小记">
      <button className="btn btn-primary" aria-expanded={openKey === NEW} onClick={() => drawer.show(NEW)}>写小记</button>
    </PageHeading>
    <Toolbar>
      <FilterChips<"all" | Status> label="小记状态" value={status} onChange={next => { setStatus(next); setPage(1); }}
        options={[{ value: "all", label: "全部", count: items.length }, { value: "published", label: "已发布", count: counts.published ?? 0 }, { value: "changed", label: "有修改", count: counts.changed ?? 0, hidden: !counts.changed && status !== "changed" }, { value: "draft", label: "草稿", count: counts.draft ?? 0 }, { value: "withdrawn", label: "撤回", count: counts.withdrawn ?? 0, hidden: !counts.withdrawn && status !== "withdrawn" }]} />
    </Toolbar>
    <Card className="table-card">
      {shown.length > 0 && <table className="data-table moment-table">
        <thead><tr><th scope="col">时间</th><th scope="col">状态</th><th scope="col">内容</th><th scope="col" className="cell-number">图片</th><th scope="col"><span className="sr-only">编辑</span></th></tr></thead>
        <tbody>{shown.map(item => <tr key={item.id} {...row(`moment:${item.id}`)}>
          <td className="cell-date"><time dateTime={item.savedAt}>{date(item.savedAt)}</time></td>
          <td className="cell-nowrap"><span className="status-badge" data-status={item.status}>{statusLabels[item.status]}</span></td>
          <td className="cell-fill moment-text">{item.text || <span className="none">只有图片</span>}</td>
          <td className="cell-number">{item.images.length || <span className="none">—</span>}</td>
          <td className="cell-actions"><OpenButton selection={drawer} item={`moment:${item.id}`} label={`编辑 ${date(item.savedAt)} 的小记`}>编辑<span aria-hidden="true"> ›</span></OpenButton></td>
        </tr>)}</tbody>
      </table>}
      {!filtered.length && <p className="data-table-empty">{status === "all" ? "还没有小记。点“写小记”，或直接粘贴一张图片。" : "没有这个状态的小记。"}</p>}
      {filtered.length > PER_PAGE && <div className="card-footer"><span>共 {filtered.length} 条 · 每页 {PER_PAGE} 条</span><Pager label="小记分页" page={current} pages={pages} go={setPage} /></div>}
    </Card>
  </>;
  return <section className="management-workspace">
    <SplitView selection={drawer} list={list} label={selected ? `编辑 ${date(selected.savedAt)} 的小记` : "写一条小记"}>
      {composing && <MomentPane key={drawerKey} selection={drawer} moment={selected} adopt={adopt} reload={setItems} pasted={pastedRef} />}
    </SplitView>
  </section>;
}

/** Writing a new moment or editing one, inside the drawer. Images join once stored, so saving and
 *  publishing wait for uploads. Swapping or closing with unsaved text asks first. */
function MomentPane({ selection, moment, adopt, reload, pasted }: { selection: Selection; moment: MomentData | null; adopt: (moment: MomentData, created: boolean) => void; reload: (items: MomentData[]) => void; pasted: React.RefObject<File[]> }) {
  const { show, guard } = selection;
  const [selected, setSelected] = useState<MomentData | null>(moment);
  const [text, setText] = useState(moment?.text ?? "");
  const [images, setImages] = useState<MediaUse[]>(moment?.images ?? []);
  const [selectingImages, setSelectingImages] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState<{ article: MomentData; action: "publish" | "unpublish" } | null>(null);
  const pendingId = useRef<string | null>(moment?.id ?? null);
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
  useEffect(() => {
    guard(dirty ? () => window.confirm(uploads.length ? "还有图片正在上传或上传失败，离开后会放弃这些图片和未保存的文字。确定离开？" : "当前文字尚未保存，确定放弃并离开？") : null);
    return () => guard(null);
  }, [dirty, uploads.length, guard]);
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
    const room = MAX_IMAGES - images.length - uploadsRef.current.length;
    if (room <= 0) { setNotice(`每条小记最多 ${MAX_IMAGES} 张图片。`); return; }
    const created = files.slice(0, room).map((file, index) => new ImageUpload(file, index));
    setNotice(files.length > room ? `每条小记最多 ${MAX_IMAGES} 张，已忽略多出的 ${files.length - room} 张。` : "");
    setUploads(value => [...value, ...created]); setSaved(false);
    for (const upload of created) void runUpload(upload);
  }
  // Images pasted on the page before the drawer opened.
  useEffect(() => {
    if (moment || !pasted.current.length) return;
    const files = pasted.current; pasted.current = [];
    addFiles(files);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  function dropUpload(upload: ImageUpload) { upload.dispose(); setUploads(value => value.filter(item => item !== upload)); }
  const save = useMutation({ mutationFn: (input: { moment: MomentData | null; id: string; text: string; images: MediaUse[] }) => input.moment
    ? apiRequest<MomentData>(`/api/admin/moments/${input.id}`, { method: "PUT", body: JSON.stringify({ expectedVersion: input.moment.version, text: input.text, images: input.images }) })
    : apiRequest<MomentData>("/api/admin/moments", { method: "POST", body: JSON.stringify({ id: input.id, text: input.text, images: input.images }) }) });
  const transition = useMutation({ mutationFn: (input: { article: MomentData; action: "publish" | "unpublish" }) => apiRequest<MomentData>(`/api/admin/moments/${input.article.id}/${input.action}`, { method: "POST", body: JSON.stringify({ expectedVersion: input.article.version }) }) });
  const created = useRef(false);
  function keep(result: MomentData) {
    setSelected(result); setText(result.text); setImages(result.images ?? []); setSaved(true); pendingId.current = result.id;
    const first = !moment && !created.current;
    adopt(result, first);
    // A new moment becomes that moment's drawer, so a reload or ↑ ↓ find it again.
    if (first) { created.current = true; guard(null); show(`moment:${result.id}`); }
  }
  async function saveCurrent(): Promise<MomentData | null> {
    setError(""); setSaved(false);
    try {
      if (selected && !dirty) return selected;
      pendingId.current ??= crypto.randomUUID();
      const result = await save.mutateAsync({ moment: selected, id: pendingId.current, text, images });
      keep(result); return result;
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
    try { keep(await transition.mutateAsync(confirmation)); setConfirmation(null); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "操作失败。"); setConfirmation(null); }
    finally { setBusy(false); }
  }
  async function reloadAll() {
    if (dirty && !window.confirm("重新加载将替换本地输入，确定继续？")) return;
    setBusy(true); setError("");
    try {
      const result = await apiRequest<{ items: MomentData[] }>("/api/admin/moments"); reload(result.items);
      const current = selected && result.items.find(item => item.id === selected.id);
      if (current) { setSelected(current); setText(current.text); setImages(current.images ?? []); setSaved(true); }
    } catch (failure) { setError(failure instanceof Error ? failure.message : "读取失败。"); }
    finally { setBusy(false); }
  }
  const disabled = busy || save.isPending || !!confirmation;
  const waiting = uploads.length > 0;
  const published = !!selected && selected.publicText !== null;
  const imageCount = images.length + uploads.length;
  const state = save.isPending ? "保存中…" : failedUploads ? "有图片上传失败" : waiting ? "图片上传中…" : error ? "未确认保存" : saved || (selected && !dirty) ? "已保存" : dirty ? "未保存" : "";
  return <>
    <div className="moment-compose" data-dropping={dropping || undefined} data-drop-hint="松开即可添加图片"
      onPaste={event => { const files = pastedImages(event.clipboardData); if (!files.length) return; event.preventDefault(); event.stopPropagation(); if (!disabled) addFiles(files); }}
      onDragOver={event => { if (!draggingFiles(event.dataTransfer)) return; event.preventDefault(); event.dataTransfer.dropEffect = disabled ? "none" : "copy"; if (!disabled) setDropping(true); }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false); }}
      onDrop={event => {
        if (!draggingFiles(event.dataTransfer)) return;
        event.preventDefault(); setDropping(false);
        if (disabled) return;
        const files = imageFiles(event.dataTransfer);
        if (files.length) addFiles(files); else setNotice("只能拖入图片文件。");
      }}>
      <PaneHead eyebrow={selected ? <><span className="status-badge" data-status={selected.status}>{statusLabels[selected.status]}</span><time className="mono" dateTime={selected.savedAt}>{date(selected.savedAt)}</time></> : "新草稿"} title={selected ? "编辑小记" : "写一条小记"} />
      <PaneSection>
        <label className="form-field"><span className="sr-only">小记文字</span><textarea aria-label="小记文字" value={text} onChange={event => { setText(event.target.value); setSaved(false); }} disabled={disabled} maxLength={5000} placeholder="留下一点此刻的想法…（可直接粘贴或拖入图片）" /></label>
        <div className="moment-compose-meta"><span>{text.length} / 5000</span>{selected?.publishedAt && <span>发布时间：{date(selected.publishedAt)}</span>}</div>
      </PaneSection>
      <PaneSection title="图片" aside={`${imageCount} / ${MAX_IMAGES}`}>
        <div className="moment-images-editor">
          {images.map((image, index) => <div className="moment-image-edit" key={image.mediaId}><img src={mediaUrl(image.mediaId, "thumb")} width={96} height={96} alt={image.alt} /><div><label className="form-field">图片描述<input aria-label={`第${index + 1}张描述`} value={image.alt} maxLength={300} disabled={disabled} onChange={event => setImages(value => value.map(item => item.mediaId === image.mediaId ? { ...item, alt: event.target.value } : item))} /></label><label className="form-field">图注<input aria-label={`第${index + 1}张图注`} value={image.caption} maxLength={500} disabled={disabled} onChange={event => setImages(value => value.map(item => item.mediaId === image.mediaId ? { ...item, caption: event.target.value } : item))} /></label><div className="moment-image-actions"><button className="text-button quiet" aria-label={`上移第${index + 1}张`} disabled={disabled || index === 0} onClick={() => setImages(value => { const next = [...value]; [next[index - 1], next[index]] = [next[index], next[index - 1]]; return next; })}>上移</button><button className="text-button quiet" aria-label={`下移第${index + 1}张`} disabled={disabled || index === images.length - 1} onClick={() => setImages(value => { const next = [...value]; [next[index + 1], next[index]] = [next[index], next[index + 1]]; return next; })}>下移</button><button className="text-button danger" aria-label={`移除第${index + 1}张`} disabled={disabled} onClick={() => setImages(value => value.filter(item => item.mediaId !== image.mediaId))}>移除</button></div></div></div>)}
          {uploads.map(upload => <PendingImage key={upload.preview} upload={upload} retry={() => void runUpload(upload)} remove={() => dropUpload(upload)} />)}
        </div>
        <div className="moment-add-images"><button className="btn btn-secondary btn-sm" disabled={disabled || imageCount >= MAX_IMAGES} onClick={() => setSelectingImages(true)}>添加图片</button><span className="muted">也可粘贴或拖入，最多 {MAX_IMAGES} 张</span></div>
        {notice && <p className="moment-image-notice" role="status">{notice}</p>}
      </PaneSection>
      {error && <PaneSection><div className="management-error" role="alert"><p>{error}</p><button className="text-button" onClick={reloadAll} disabled={busy}>重新加载</button></div></PaneSection>}
      <div className="lk-pane-footer"><span className="grow" role="status">{state}</span>
      <button className="btn btn-secondary btn-sm" title={waiting ? "图片上传完成后可保存" : undefined} onClick={() => { setBusy(true); void saveCurrent().finally(() => setBusy(false)); }} disabled={disabled || waiting || (!selected && !text.trim() && !images.length)}>保存草稿</button>
      <button className="btn btn-primary btn-sm" title={waiting ? "图片上传完成后可发布" : undefined} disabled={disabled || waiting || (!text.trim() && !images.length)} onClick={event => void prepare("publish", event.currentTarget)}>{published ? "发布修改" : "发布小记"}</button></div>
      {published && <PaneSection title="撤回"><p>从公开信息流移除，文字仍保留在后台，之后可以再发布。</p><button className="text-button danger" disabled={disabled || waiting} onClick={event => void prepare("unpublish", event.currentTarget)}>撤回</button></PaneSection>}
    </div>
    <MediaPicker open={selectingImages} onOpenChange={setSelectingImages} gallery={false} onSelect={chosen => { setImages(value => [...value, ...chosen.filter(item => !value.some(current => current.mediaId === item.mediaId))].slice(0, MAX_IMAGES - uploads.length)); setSaved(false); }} />
    <Dialog.Root open={!!confirmation} onOpenChange={open => { if (!open && !busy) setConfirmation(null); }}><Dialog.Portal><Dialog.Overlay className="dialog-overlay" /><Dialog.Content className="confirm-dialog" onCloseAutoFocus={event => { event.preventDefault(); actionTrigger.current?.focus(); }}><Dialog.Title>{confirmation?.action === "unpublish" ? "撤回小记" : "发布小记"}</Dialog.Title><Dialog.Description>{confirmation?.action === "unpublish" ? "小记将从公开信息流移除，文字仍保留在后台。" : "发布已保存的文字快照，后续草稿修改不会直接改变公开内容。"}</Dialog.Description><p className="moment-confirm-text">{confirmation?.article.text}</p>{!!confirmation?.article.images.length && <p>{confirmation.article.images.length} 张图片，按保存顺序发布</p>}<div className="dialog-actions"><Dialog.Close asChild><button className="btn btn-secondary" disabled={busy}>取消</button></Dialog.Close><button className={`btn ${confirmation?.action === "unpublish" ? "btn-danger" : "btn-primary"}`} disabled={busy} onClick={confirm}>{busy ? "提交中…" : "确认"}</button></div></Dialog.Content></Dialog.Portal></Dialog.Root>
  </>;
}
