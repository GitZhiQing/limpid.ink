"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api-client";
import { bytesLabel, mediaUrl, type MediaInfo, type MediaReference } from "@/lib/media";
import type { UndoToken } from "@/lib/undo";
import { MediaRepairTools } from "../media-repair-tools";
import { useToast } from "../ui/toast";
import { Icon } from "../../icon";

/* The media viewer: the picture fills the window on a dark ground, an information column on
   the right — the default description used for new insertions, where the image is used, recycling,
   and the file check. ← → step through the grid; Esc closes and focus goes back to the tile. Nothing
   is asked before acting: recycling happens at once and the toast offers undo. */

const uploaded = (value: string) => new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value)).replaceAll("/", ".");
const stateLabels = { processing: "上传未完成", failed: "上传失败", recycled: "已回收", purging: "等待清理", ready: "" } as const;
const referenceHref = (reference: MediaReference) => reference.kind === "article" ? `/admin/posts/${reference.id}` : reference.kind === "moment" ? `/admin/moments?item=${reference.id}` : "/admin/posts/about";
type Values = { alt: string; caption: string; source: string };

export function MediaViewer({ id, listed, position, step, close, updated }: {
  id: string; listed: MediaInfo | null;
  /** "3 / 40" within what the grid shows; null when the image is not in it. */
  position: string | null;
  step: ((delta: 1 | -1) => void) | null;
  close: () => void; updated: () => void;
}) {
  const toast = useToast();
  const dialog = useRef<HTMLDialogElement>(null);
  const detail = useQuery({ queryKey: ["media", "details", id], queryFn: () => apiRequest<{ item: MediaInfo; references: MediaReference[] }>(`/api/admin/media/${id}`) });
  const item = detail.data?.item ?? listed;
  const references = detail.data?.references;
  const [values, setValues] = useState<Values | null>(listed ? { alt: listed.alt, caption: listed.caption, source: listed.source } : null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  useEffect(() => { if (detail.data && !values) setValues({ alt: detail.data.item.alt, caption: detail.data.item.caption, source: detail.data.item.source }); }, [detail.data, values]);
  const dirty = !!item && !!values && (values.alt !== item.alt || values.caption !== item.caption || values.source !== item.source);
  const latest = useRef({ dirty, step, close });
  latest.current = { dirty, step, close };
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  const save = useMutation({ mutationFn: (next: Values) => apiRequest<{ item: MediaInfo }>(`/api/admin/media/${id}`, { method: "PATCH", body: JSON.stringify({ expectedVersion: item!.version, values: next }) }) });
  const recycle = useMutation({ mutationFn: () => apiRequest<{ undo?: UndoToken }>(`/api/admin/media/${id}`, { method: "DELETE", body: JSON.stringify({ expectedVersion: item!.version }) }) });
  async function keep() {
    if (!values || !dirty) return true;
    setError(""); setSaved(false);
    try { await save.mutateAsync(values); setSaved(true); updated(); await detail.refetch(); return true; }
    catch (failure) { setError(failure instanceof Error ? failure.message : "说明没有保存。"); return false; }
  }
  // Moving on keeps what was typed: the description is saved first (a failure stays here to be seen).
  async function leave(then: () => void) { if (await keep()) then(); }
  async function recycleNow() {
    if (!item) return;
    setError("");
    try {
      const result = await recycle.mutateAsync();
      updated();
      toast.show({ message: `${item.originalName} 已移到回收站`, undo: result.undo, after: updated });
      if (step) step(1); else close();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "没能回收。"); }
  }
  const ready = item?.state === "ready";
  const used = (item?.references ?? 0) > 0;
  return <dialog ref={dialog} className="lk-viewer" aria-label={item ? `图片 ${item.originalName}` : "图片"}
    onCancel={event => { event.preventDefault(); void leave(close); }}
    onKeyDown={event => {
      if (event.altKey || event.ctrlKey || event.metaKey || (event.target as Element).closest("input, textarea")) return;
      if (event.key === "ArrowRight" && step) { event.preventDefault(); void leave(() => step(1)); }
      if (event.key === "ArrowLeft" && step) { event.preventDefault(); void leave(() => step(-1)); }
    }}>
    <div className="lk-viewer-stage" onClick={event => { if (event.target === event.currentTarget) void leave(close); }}>
      {item && ready
        ? /* eslint-disable-next-line @next/next/no-img-element */ <img key={item.id} src={mediaUrl(item.id)} alt={item.alt || item.originalName} />
        : <p className="lk-viewer-state">{item ? stateLabels[item.state] : "正在读取…"}</p>}
      {step && <>
        <button type="button" className="lk-viewer-nav previous" aria-label="上一张" title="上一张（←）" onClick={() => void leave(() => step(-1))}><Icon name="previous" /></button>
        <button type="button" className="lk-viewer-nav next" aria-label="下一张" title="下一张（→）" onClick={() => void leave(() => step(1))}><Icon name="next" /></button>
      </>}
    </div>
    <aside className="lk-viewer-info" aria-label="图片信息">
      <header className="lk-viewer-head">
        <div>
          <h2>{item?.originalName ?? "图片"}</h2>
          {item && <p className="lk-viewer-sub">{item.width} × {item.height} · {bytesLabel(item.bytes)} · {uploaded(item.createdAt)}{position && <> · {position}</>}</p>}
        </div>
        <button type="button" className="lk-icon-button" aria-label="关闭" title="关闭（Esc）" onClick={() => void leave(close)}>×</button>
      </header>
      {error && <p className="lk-viewer-error" role="alert">{error}</p>}
      {item && ready && values && <section className="lk-viewer-section" aria-label="插入时的默认说明">
        <h3>插入时的默认说明</h3>
        {(["alt", "caption", "source"] as const).map((field, index) => <label key={field} className="lk-viewer-field"><span>{["描述", "图注", "来源"][index]}</span>
          <input value={values[field]} maxLength={field === "alt" ? 300 : 500} placeholder={["给看不到图片的读者", "显示在图片下方，可留空", "https://，可留空"][index]}
            onChange={event => { setSaved(false); setValues(value => value && ({ ...value, [field]: event.target.value })); }}
            onBlur={() => void keep()}
            onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); void keep(); } }} />
        </label>)}
        <p className="lk-viewer-note" role="status">{save.isPending ? "保存中…" : saved && !dirty ? "已保存。已经插入的地方不受影响。" : "只用于以后插入；已经插入的地方不受影响。"}</p>
      </section>}
      <section className="lk-viewer-section" aria-label="引用位置">
        <h3>在用{references && <span> {references.length}</span>}</h3>
        {!references && <p className="lk-viewer-note" role="status">正在读取…</p>}
        {references && (references.length
          ? <ul className="lk-viewer-uses">{references.map((reference, index) => <li key={index}><Link href={referenceHref(reference)}>{reference.title}</Link><span>{reference.scope}{reference.revision ? ` · 第 ${reference.revision} 版` : ""}</span></li>)}</ul>
          : <p className="lk-viewer-note">没有地方在用。</p>)}
      </section>
      <section className="lk-viewer-section lk-viewer-actions" aria-label="操作">
        {ready && <a className="lk-quiet-button" href={mediaUrl(id)} target="_blank" rel="noopener">打开原图<Icon name="external" className="external" /></a>}
        {item && item.state !== "recycled" && item.state !== "purging" && <button type="button" className="lk-quiet-button lk-danger" disabled={used || recycle.isPending} title={used ? "还有地方在用（包括草稿、历史版本和回收站里的内容），先在那里换掉它" : undefined} onClick={() => void recycleNow()}>{used ? "回收（在用）" : "移到回收站"}</button>}
      </section>
      {item && <section className="lk-viewer-section"><MediaRepairTools item={item} updated={() => { updated(); void detail.refetch(); }} /></section>}
    </aside>
  </dialog>;
}
