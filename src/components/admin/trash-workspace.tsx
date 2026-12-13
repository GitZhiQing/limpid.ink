"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api-client";
import { fullDay } from "@/lib/admin-format";
import { mediaUrl } from "@/lib/media";
import type { TrashItem } from "@/lib/overview";
import { useToast } from "./ui/toast";
import { overviewKey } from "./shell/sidebar";

/* The recycle bin (plan 4.1): articles and images together, newest first; filter by kind, restore in
   one click. Nothing here is ever erased. Moments join when they get a recycle bin of their own. */

type Kind = "all" | TrashItem["kind"];
const kinds: [Kind, string][] = [["all", "全部"], ["article", "文章"], ["media", "图片"]];

export function TrashWorkspace({ initial }: { initial: TrashItem[] }) {
  const client = useQueryClient();
  const toast = useToast();
  const [kind, setKind] = useState<Kind>("all");
  const trash = useQuery({ queryKey: ["trash"], queryFn: () => apiRequest<{ items: TrashItem[] }>("/api/admin/trash"), initialData: { items: initial } });
  const restore = useMutation({ mutationFn: (item: TrashItem) => item.kind === "article"
    ? apiRequest(`/api/admin/posts/${item.id}/recycle/restore`, { method: "POST", body: JSON.stringify({ expectedVersion: item.version }) })
    : apiRequest(`/api/admin/media/${item.id}`, { method: "PATCH", body: JSON.stringify({ expectedVersion: item.version, action: "restore" }) }) });
  const items = trash.data.items;
  const shown = items.filter(item => kind === "all" || item.kind === kind);
  const counts = { all: items.length, article: items.filter(item => item.kind === "article").length, media: items.filter(item => item.kind === "media").length };
  async function bring(item: TrashItem) {
    try {
      await restore.mutateAsync(item);
      await Promise.all([client.invalidateQueries({ queryKey: ["trash"] }), client.invalidateQueries({ queryKey: overviewKey }), client.invalidateQueries({ queryKey: item.kind === "article" ? ["admin-posts"] : ["media"] })]);
      toast.show({ message: `已恢复《${item.title}》`, link: item.kind === "article" ? { label: "打开", href: `/admin/posts/${item.id}` } : undefined });
    } catch (failure) { toast.show({ message: failure instanceof Error ? failure.message : "没能恢复。", tone: "error" }); }
  }
  return <section className="lk-page lk-trash" aria-labelledby="trash-title">
    <header className="lk-page-head">
      <h1 id="trash-title">回收站</h1>
      {items.length > 0 && <div className="lk-segments" role="group" aria-label="类型">{kinds.map(([value, label]) => <button key={value} type="button" aria-pressed={kind === value} onClick={() => setKind(value)}>{label}<span>{counts[value]}</span></button>)}</div>}
    </header>
    {trash.error && <p className="error" role="alert">{trash.error.message}</p>}
    {shown.length ? <ul className="lk-trash-list">{shown.map(item => <li key={`${item.kind}:${item.id}`} className="lk-trash-item">
      {item.kind === "media" ? <img src={mediaUrl(item.id, "thumb")} alt="" width={40} height={40} loading="lazy" className="lk-trash-thumb" /> : <span className="lk-trash-kind" aria-hidden="true">文</span>}
      <span className="lk-trash-text"><span className="lk-trash-title">{item.title}</span><span className="lk-trash-detail">{item.kind === "article" ? "文章" : "图片"} · <span className="mono">{item.detail}</span></span></span>
      {item.deletedAt && <time className="lk-trash-when" dateTime={item.deletedAt}>{fullDay(item.deletedAt)}</time>}
      <button type="button" className="lk-quiet-button" disabled={restore.isPending} onClick={() => void bring(item)} aria-label={`恢复《${item.title}》`}>恢复</button>
    </li>)}</ul>
      : <p className="lk-trash-empty">{items.length ? "这一类是空的。" : <>回收站是空的<br /><span>回收站里的内容不会出现在前台，随时可以恢复。</span></>}</p>}
  </section>;
}
