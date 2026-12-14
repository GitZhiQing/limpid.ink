"use client";

import { useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api-client";
import { fullDay } from "@/lib/admin-format";
import { mediaUrl } from "@/lib/media";
import { PURGE_BATCH_SIZE, type PurgeResult, type TrashItem } from "@/lib/overview";
import { useToast } from "./ui/toast";
import { BulkBar, useBulkSelection } from "./ui/bulk-selection";
import { overviewKey } from "./shell/sidebar";

/* The recycle bin: restore in one click. Permanent removal always confirms a frozen
   snapshot, including when the user selects an entire category. */

type Kind = "all" | TrashItem["kind"];
const kinds: [Kind, string][] = [["all", "全部"], ["article", "文章"], ["moment", "小记"], ["media", "图片"]];
const kindLabels: Record<TrashItem["kind"], string> = { article: "文章", moment: "小记", media: "图片" };
const restorePath: Record<TrashItem["kind"], (id: string) => string> = {
  article: id => `/api/admin/posts/${id}/recycle/restore`, moment: id => `/api/admin/moments/${id}/restore`, media: id => `/api/admin/media/${id}`
};
const listKey: Record<TrashItem["kind"], string> = { article: "admin-posts", moment: "admin-moments", media: "media" };

function TrashThumbnail({ id }: { id: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <span className="lk-trash-kind" role="img" aria-label="缩略图不可用">图</span>;
  return <img src={mediaUrl(id, "thumb")} alt="" width={40} height={40} loading="lazy" className="lk-trash-thumb"
    ref={node => { if (node?.complete && !node.naturalWidth) setFailed(true); }} onError={() => setFailed(true)} />;
}

type PurgeChoice = { items: TrashItem[]; title: string; clear: boolean };
const selectionKey = (item: TrashItem) => `${item.kind}:${item.id}:${item.version}`;

function PurgeDialog({ choice, busy, close, confirm }: {
  choice: PurgeChoice; busy: boolean; close: () => void; confirm: () => void;
}) {
  const [acknowledged, setAcknowledged] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const multiple = choice.clear || choice.items.length > 1;
  const hasArticles = choice.items.some(item => item.kind === "article");
  const hasImages = choice.items.some(item => item.kind === "media");
  return <Dialog.Root open onOpenChange={open => { if (!open && !busy) close(); }}>
    <Dialog.Portal><Dialog.Overlay className="dialog-overlay" />
      <Dialog.Content className="confirm-dialog lk-purge-dialog" onOpenAutoFocus={event => { event.preventDefault(); cancel.current?.focus(); }}>
        <Dialog.Title>{choice.title}？</Dialog.Title>
        <Dialog.Description>将彻底删除以下 {choice.items.length} 项，<strong className="lk-danger">无法撤销或从回收站恢复。</strong></Dialog.Description>
        <ul className="lk-purge-list" aria-label="待删除内容">{choice.items.map(item => <li key={selectionKey(item)}>
          <span>{kindLabels[item.kind]}</span><div>{item.title}<small>{item.detail}</small></div>
        </li>)}</ul>
        {hasArticles && <p>文章的所有历史版本、评论和旧网址跳转也会删除。</p>}
        {hasImages && <p>所选图片的原图、缩略图和修复版本都会从服务器删除。</p>}
        {choice.items.some(item => item.kind !== "media") && <p className="muted">删除文章或小记不会连带删除素材库中的配图。</p>}
        {multiple && <label className="lk-purge-check"><input type="checkbox" disabled={busy} checked={acknowledged} onChange={event => setAcknowledged(event.target.checked)} />我已核对以上内容，确认无法恢复</label>}
        <div className="dialog-actions">
          <Dialog.Close asChild><button type="button" ref={cancel} className="btn btn-secondary" disabled={busy}>取消</button></Dialog.Close>
          <button type="button" className="btn btn-danger" disabled={busy || (multiple && !acknowledged)} onClick={confirm}>{busy ? "正在删除…" : choice.clear ? "确认清空" : "确认彻底删除"}</button>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

export function TrashWorkspace({ initial }: { initial: TrashItem[] }) {
  const client = useQueryClient();
  const toast = useToast();
  const [kind, setKind] = useState<Kind>("all");
  const trash = useQuery({ queryKey: ["trash"], queryFn: () => apiRequest<{ items: TrashItem[] }>("/api/admin/trash"), initialData: { items: initial } });
  const restore = useMutation({ mutationFn: (item: TrashItem) => item.kind === "media"
    ? apiRequest(restorePath.media(item.id), { method: "PATCH", body: JSON.stringify({ expectedVersion: item.version, action: "restore" }) })
    : apiRequest(restorePath[item.kind](item.id), { method: "POST", body: JSON.stringify({ expectedVersion: item.version }) }) });
  const items = trash.data.items;
  const shown = items.filter(item => kind === "all" || item.kind === kind);
  const counts = { all: items.length, article: items.filter(item => item.kind === "article").length, moment: items.filter(item => item.kind === "moment").length, media: items.filter(item => item.kind === "media").length };
  const selection = useBulkSelection(shown, selectionKey);
  const [choice, setChoice] = useState<PurgeChoice | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const [warning, setWarning] = useState("");
  const clearLabel = kind === "all" ? "清空回收站" : `清空${kindLabels[kind]}`;
  function ask(rows: TrashItem[], clear = false) {
    if (!rows.length) return;
    trigger.current = document.activeElement as HTMLElement | null;
    setChoice({ items: [...rows], clear, title: clear ? clearLabel : rows[0].purging && rows.length === 1 ? "重试清理" : "彻底删除" });
  }
  function closeDialog() {
    setChoice(null);
    requestAnimationFrame(() => (trigger.current?.isConnected ? trigger.current : document.getElementById("trash-title"))?.focus());
  }
  const purge = useMutation({
    mutationFn: async (rows: TrashItem[]) => {
      let deleted = 0, pending = 0;
      for (let i = 0; i < rows.length; i += PURGE_BATCH_SIZE) {
        const batch = rows.slice(i, i + PURGE_BATCH_SIZE).map(({ kind, id, version }) => ({ kind, id, expectedVersion: version }));
        try {
          const result = await apiRequest<PurgeResult>("/api/admin/trash", { method: "DELETE", body: JSON.stringify({ confirm: true, items: batch }) });
          deleted += result.deleted; pending += result.pending;
          if (pending) break;
        } catch (error) {
          const message = error instanceof Error ? error.message : "删除结果未确认，请刷新后核对。";
          throw new Error(deleted ? `前 ${deleted} 项已删除，后续操作停止。${message}` : message);
        }
      }
      return { deleted, pending };
    },
    onSuccess: ({ deleted, pending }) => {
      if (pending) setWarning(`已彻底删除 ${deleted} 项，${pending} 张图片的文件尚未清理完毕。后续批次已停止，请检查存储权限后重试。`);
      else { setWarning(""); toast.show({ message: `已彻底删除 ${deleted} 项` }); }
    },
    onError: error => setWarning(error.message),
    onSettled: async () => {
      selection.close();
      await Promise.all([["trash"], overviewKey, ["media"], ["admin-posts"], ["admin-moments"], ["taxonomy"], ["revisions"]]
        .map(queryKey => client.invalidateQueries({ queryKey })));
      closeDialog();
    }
  });
  const busy = restore.isPending || purge.isPending;
  async function bring(item: TrashItem) {
    try {
      await restore.mutateAsync(item);
      await Promise.all([client.invalidateQueries({ queryKey: ["trash"] }), client.invalidateQueries({ queryKey: overviewKey }), client.invalidateQueries({ queryKey: [listKey[item.kind]] })]);
      toast.show({ message: item.kind === "moment" ? "已恢复小记" : `已恢复《${item.title}》`, link: item.kind === "article" ? { label: "打开", href: `/admin/posts/${item.id}` } : item.kind === "moment" ? { label: "查看", href: `/admin/moments?item=${item.id}` } : undefined });
    } catch (failure) { toast.show({ message: failure instanceof Error ? failure.message : "没能恢复。", tone: "error" }); }
  }
  return <section className="lk-page lk-trash" aria-labelledby="trash-title">
    <header className="lk-page-head">
      <div className="lk-collection-title">
        <h1 id="trash-title" tabIndex={-1}>回收站</h1>
        {(shown.length > 0 || selection.active) && <button type="button" className="lk-quiet-button" disabled={busy} aria-pressed={selection.active}
          onClick={selection.active ? selection.close : selection.start}>{selection.active ? "取消选择" : "批量选择"}</button>}
      </div>
      {items.length > 0 && <div className="lk-trash-tools">
        <div className="lk-segments" role="group" aria-label="类型">{kinds.map(([value, label]) => <button key={value} type="button" aria-pressed={kind === value}
          onClick={() => { selection.close(); setKind(value); }}>{label}<span>{counts[value]}</span></button>)}</div>
        {!selection.active && shown.length > 0 && <button type="button" className="lk-quiet-button lk-danger" disabled={busy} onClick={() => ask(shown, true)}>{clearLabel}</button>}
      </div>}
    </header>
    {selection.active && <BulkBar selection={selection} available={shown.length} busy={busy} label="全选" action="彻底删除" onAction={() => ask(selection.selected)} />}
    {warning && <p className="error" role="alert">{warning}</p>}
    {trash.error && <p className="error" role="alert">{trash.error.message}</p>}
    {shown.length ? <ul className="lk-trash-list">{shown.map(item => {
      const info = <>
        {item.kind === "media" && !item.purging ? <TrashThumbnail key={item.version} id={item.id} /> : <span className="lk-trash-kind" aria-hidden="true">{item.kind === "moment" ? "记" : item.kind === "media" ? "图" : "文"}</span>}
        <span className="lk-trash-text">
          <span className="lk-trash-title" title={item.title}>{item.title}</span>
          {item.purging ? <span className="lk-trash-pending">文件未清理完，不能恢复</span> : <span className="lk-trash-detail">{kindLabels[item.kind]} · <span className="mono">{item.detail}</span></span>}
        </span>
        {item.deletedAt && <time className="lk-trash-when" dateTime={item.deletedAt}>{fullDay(item.deletedAt)}</time>}
      </>;
      return <li key={selectionKey(item)} className="lk-trash-item" data-selected={selection.checked(item) || undefined}>
        {selection.active ? <label className="lk-trash-select">
          <input type="checkbox" aria-label={`选择${kindLabels[item.kind]}《${item.title}》`} checked={selection.checked(item)} disabled={busy} onChange={() => selection.toggle(item)} />{info}
        </label> : <>
          {info}
          {!item.purging && <button type="button" className="lk-quiet-button" disabled={busy} onClick={() => void bring(item)} aria-label={`恢复《${item.title}》`}>恢复</button>}
          <button type="button" className="lk-quiet-button lk-danger" disabled={busy} onClick={() => ask([item])}
            aria-label={`${item.purging ? "重试清理" : "彻底删除"}《${item.title}》`}>{item.purging ? "重试清理" : "彻底删除"}</button>
        </>}
      </li>;
    })}</ul>
      : <p className="lk-trash-empty">{items.length ? "这一类是空的。" : <>回收站是空的<br /><span>移到这里的内容不会公开，也不会自动清空。</span></>}</p>}
    {choice && <PurgeDialog choice={choice} busy={purge.isPending} close={closeDialog} confirm={() => purge.mutate(choice.items)} />}
  </section>;
}
