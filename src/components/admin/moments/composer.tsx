"use client";

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { DndContext, PointerSensor, KeyboardSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, horizontalListSortingStrategy, sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { MOMENT_IMAGE_LIMIT, MOMENT_TEXT_LIMIT, type MomentVisibility } from "@/lib/management";
import { ImageUpload, draggingFiles, imageFiles, pastedImages } from "@/lib/media-upload";
import { mediaUrl, type MediaUse } from "@/lib/media";
import { Popover } from "../ui/popover";
import { ImageChooser, asUse } from "../ui/image-chooser";
import { Icon } from "../../icon";

/* The moment composer: the box at the top of the timeline, and the same box when a
   moment is edited in place.
   - The text grows with what is typed. Ctrl/⌘ Enter posts (or saves); Esc leaves an edit.
   - Images form a strip under the text: drag to reorder, × to remove, click one for its description
     and caption. Pasted, dropped or uploaded images show their progress there; posting waits for them
     and the button says so ("等 2 张图片…").
   - Limits appear only near them: "还能写 N 字" past 4500 characters, "还能加 N 张" from 7 images.
   - "仅自己可见" in the box's bottom line. */

export type ComposerValue = { text: string; images: MediaUse[]; visibility: MomentVisibility };
const TEXT_WARN = 4500, IMAGE_WARN = 7;
const characters = (text: string) => text.length;

function Pending({ upload, retry, remove }: { upload: ImageUpload; retry: () => void; remove: () => void }) {
  useSyncExternalStore(upload.subscribe, () => upload.version, () => upload.version);
  const failed = upload.state === "failed";
  return <li className="lk-strip-item" data-state={upload.state} title={failed ? upload.error : upload.name}>
    <img src={upload.preview} alt="" width={72} height={72} />
    {failed
      ? <span className="lk-strip-failed"><button type="button" className="lk-link-button" onClick={retry}>重试</button></span>
      : <span className="lk-strip-progress" role="progressbar" aria-label={`${upload.name} 上传进度`} aria-valuenow={upload.progress} style={{ "--progress": `${upload.progress}%` } as React.CSSProperties} />}
    <button type="button" className="lk-strip-remove" aria-label={failed ? `移除 ${upload.name}` : `取消上传 ${upload.name}`} onClick={remove}><Icon name="close" /></button>
    {failed && <span className="sr-only" role="alert">{upload.name} 上传失败：{upload.error}</span>}
  </li>;
}

function StripImage({ image, index, disabled, change, remove }: { image: MediaUse; index: number; disabled: boolean; change: (value: MediaUse) => void; remove: () => void }) {
  const sortable = useSortable({ id: image.mediaId, disabled });
  const [open, setOpen] = useState(false);
  const style = { transform: CSS.Transform.toString(sortable.transform), transition: sortable.transition };
  return <li ref={sortable.setNodeRef} style={style} className="lk-strip-item" data-dragging={sortable.isDragging || undefined}>
    <Popover open={open} onOpenChange={setOpen} label={`第 ${index + 1} 张图片的说明`} className="lk-strip-pop" trigger={
      <button type="button" className="lk-strip-thumb" aria-label={`第 ${index + 1} 张图片：${image.alt || "没有描述"}。拖动排序，点开填描述和图注`} {...sortable.attributes} {...sortable.listeners}>
        <img src={mediaUrl(image.mediaId, "thumb")} alt="" width={72} height={72} draggable={false} />
        {(image.alt || image.caption) && <span className="lk-strip-noted" aria-hidden="true" />}
      </button>}>
      <div className="lk-image-form">
        {(["alt", "caption"] as const).map(field => <label key={field} className="lk-image-field"><span>{field === "alt" ? "描述" : "图注"}</span>
          <input value={image[field]} maxLength={field === "alt" ? 300 : 500} placeholder={field === "alt" ? "给看不到图片的读者" : "显示在图片下方，可留空"} aria-label={`第${index + 1}张${field === "alt" ? "描述" : "图注"}`}
            onChange={event => change({ ...image, [field]: event.target.value })}
            onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); setOpen(false); } }} />
        </label>)}
      </div>
    </Popover>
    <button type="button" className="lk-strip-remove" aria-label={`移除第 ${index + 1} 张`} disabled={disabled} onClick={remove}><Icon name="close" /></button>
  </li>;
}

export function MomentComposer({ initial, submitLabel, busy = false, autoFocus = false, placeholder = "此刻在想什么…", keepsText = false, pastedRef, onSubmit, onCancel, onChange, extra }: {
  initial: ComposerValue; submitLabel: string; busy?: boolean; autoFocus?: boolean; placeholder?: string;
  /** The caller keeps the text somewhere (the new moment, in this browser), so leaving loses nothing typed. */
  keepsText?: boolean;
  /** Files pasted somewhere else on the page, for this box to take. */
  pastedRef?: React.RefObject<((files: File[]) => void) | null>;
  /** Post or save. Resolves true when done (the box then resets to what the caller gives it next). */
  onSubmit: (value: ComposerValue) => Promise<boolean>;
  onCancel?: () => void;
  onChange?: (value: ComposerValue, uploading: number) => void;
  /** Shown at the left of the bottom line, after the image button. */
  extra?: React.ReactNode;
}) {
  const [text, setText] = useState(initial.text);
  const [images, setImages] = useState<MediaUse[]>(initial.images);
  const [visibility, setVisibility] = useState<MomentVisibility>(initial.visibility);
  const [uploads, setUploads] = useState<ImageUpload[]>([]);
  const [notice, setNotice] = useState("");
  const [dropping, setDropping] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const uploadsRef = useRef(uploads);
  uploadsRef.current = uploads;
  const imagesRef = useRef(images);
  imagesRef.current = images;
  useEffect(() => () => { for (const upload of uploadsRef.current) upload.dispose(); }, []);
  // The caller may replace what is in the box (a post went out, a draft came back from storage).
  const seen = useRef(initial);
  if (seen.current !== initial) { seen.current = initial; setText(initial.text); setImages(initial.images); setVisibility(initial.visibility); }
  useEffect(() => { onChange?.({ text, images, visibility }, uploads.length); }, [text, images, visibility, uploads.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const element = area.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight}px`;
  }, [text]);
  useEffect(() => {
    if (!autoFocus) return;
    const element = area.current;
    element?.focus({ preventScroll: true });
    element?.setSelectionRange(element.value.length, element.value.length);
  }, [autoFocus]);

  async function run(upload: ImageUpload) {
    const running = upload.start();
    setUploads(value => [...value]);
    const result = await running;
    if (!result) { setUploads(value => [...value]); return; }
    setUploads(value => value.filter(item => item !== upload));
    setImages(value => value.some(item => item.mediaId === result.id) || value.length >= MOMENT_IMAGE_LIMIT ? value : [...value, asUse(result)]);
    upload.dispose();
  }
  function addFiles(files: File[]) {
    const room = MOMENT_IMAGE_LIMIT - imagesRef.current.length - uploadsRef.current.length;
    if (room <= 0) { setNotice(`一条小记最多 ${MOMENT_IMAGE_LIMIT} 张图片。`); return; }
    const created = files.slice(0, room).map((file, index) => new ImageUpload(file, index));
    setNotice(files.length > room ? `一条小记最多 ${MOMENT_IMAGE_LIMIT} 张，多出的 ${files.length - room} 张没有加。` : "");
    setUploads(value => [...value, ...created]);
    for (const upload of created) void run(upload);
  }
  if (pastedRef) pastedRef.current = addFiles;
  function drop(upload: ImageUpload) { upload.dispose(); setUploads(value => value.filter(item => item !== upload)); }

  // Leaving the page loses images still uploading, and (for an edit, which is not kept locally) the
  // changed text: the browser asks first.
  const dirty = text !== initial.text || JSON.stringify(images) !== JSON.stringify(initial.images) || visibility !== initial.visibility;
  const risky = uploads.length > 0 || (!keepsText && dirty);
  useEffect(() => {
    if (!risky) return;
    const unload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", unload);
    return () => window.removeEventListener("beforeunload", unload);
  }, [risky]);

  const waiting = uploads.filter(upload => upload.state !== "failed").length;
  const failed = uploads.length - waiting;
  const empty = !text.trim() && !images.length;
  const over = characters(text) > MOMENT_TEXT_LIMIT;
  const count = images.length + uploads.length;
  async function submit() {
    if (busy || waiting || failed || empty || over) return;
    if (await onSubmit({ text, images, visibility })) setNotice("");
  }
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  function moved(event: DragEndEvent) {
    if (!event.over || event.active.id === event.over.id) return;
    setImages(value => { const ids = value.map(item => item.mediaId); return arrayMove(value, ids.indexOf(String(event.active.id)), ids.indexOf(String(event.over!.id))); });
  }
  const label = waiting ? `等 ${waiting} 张图片…` : submitLabel;
  return <div className="lk-composer" data-dropping={dropping || undefined} data-drop-hint="松开即可添加图片"
    onPaste={event => { const files = pastedImages(event.clipboardData); if (!files.length) return; event.preventDefault(); event.stopPropagation(); if (!busy) addFiles(files); }}
    onDragOver={event => { if (!draggingFiles(event.dataTransfer)) return; event.preventDefault(); event.dataTransfer.dropEffect = busy ? "none" : "copy"; if (!busy) setDropping(true); }}
    onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false); }}
    onDrop={event => {
      if (!draggingFiles(event.dataTransfer)) return;
      event.preventDefault(); event.stopPropagation(); setDropping(false);
      if (busy) return;
      const files = imageFiles(event.dataTransfer);
      if (files.length) addFiles(files); else setNotice("只能拖入图片文件。");
    }}>
    <textarea ref={area} className="lk-composer-text" rows={2} value={text} placeholder={placeholder} aria-label="小记文字" disabled={busy}
      onChange={event => setText(event.target.value)}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void submit(); }
        if (event.key === "Escape" && onCancel) { event.preventDefault(); onCancel(); }
      }} />
    {count > 0 && <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={moved}>
      <SortableContext items={images.map(image => image.mediaId)} strategy={horizontalListSortingStrategy}>
        <ul className="lk-strip" aria-label="图片">
          {images.map((image, index) => <StripImage key={image.mediaId} image={image} index={index} disabled={busy}
            change={next => setImages(value => value.map(item => item.mediaId === image.mediaId ? next : item))}
            remove={() => setImages(value => value.filter(item => item.mediaId !== image.mediaId))} />)}
          {uploads.map(upload => <Pending key={upload.preview} upload={upload} retry={() => void run(upload)} remove={() => drop(upload)} />)}
        </ul>
      </SortableContext>
    </DndContext>}
    {notice && <p className="lk-composer-notice" role="status">{notice}</p>}
    <div className="lk-composer-bar">
      <Popover open={choosing} onOpenChange={setChoosing} label="添加图片" className="lk-insert-pop" trigger={
        <button type="button" className="lk-quiet-button" disabled={busy || count >= MOMENT_IMAGE_LIMIT}>图片</button>}>
        <ImageChooser limit={MOMENT_IMAGE_LIMIT - count} many={total => `添加 ${total} 张`} hint="点一张添加，按住 Ctrl 多选；也可以直接粘贴或拖进来"
          choose={items => { setImages(value => [...value, ...items.map(asUse).filter(item => !value.some(current => current.mediaId === item.mediaId))].slice(0, MOMENT_IMAGE_LIMIT - uploadsRef.current.length)); setChoosing(false); area.current?.focus(); }}
          upload={files => { setChoosing(false); addFiles(files); }} />
      </Popover>
      <label className="lk-composer-private"><input type="checkbox" checked={visibility === "private"} disabled={busy} onChange={event => setVisibility(event.target.checked ? "private" : "public")} />仅自己可见</label>
      {extra}
      <span className="lk-composer-limits" aria-live="polite">
        {characters(text) > TEXT_WARN && <span data-over={over || undefined}>{over ? `超出 ${characters(text) - MOMENT_TEXT_LIMIT} 字` : `还能写 ${MOMENT_TEXT_LIMIT - characters(text)} 字`}</span>}
        {count >= IMAGE_WARN && <span>{count >= MOMENT_IMAGE_LIMIT ? "图片已满" : `还能加 ${MOMENT_IMAGE_LIMIT - count} 张`}</span>}
        {failed > 0 && <span data-over>{failed} 张没传上</span>}
      </span>
      {onCancel && <button type="button" className="lk-quiet-button" onClick={onCancel} disabled={busy}>取消</button>}
      <button type="button" className="btn btn-primary btn-sm lk-composer-submit" disabled={busy || !!waiting || !!failed || empty || over} title="Ctrl/⌘ Enter" onClick={() => void submit()}>{label}</button>
    </div>
  </div>;
}
