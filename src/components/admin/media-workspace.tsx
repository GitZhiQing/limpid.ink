"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as Dialog from "@radix-ui/react-dialog";
import { apiRequest } from "@/lib/api-client";
import { bytesLabel, mediaUrl, type MediaInfo, type MediaList, type MediaReference } from "@/lib/media";
import { UploadControl, dropZone, usePageImagePaste, useUploadFiles } from "./media-picker";
import { MediaRepairTools } from "./media-repair-tools";
import { Pager } from "./pager";

function MediaDetails({ item, updated }: { item: MediaInfo; updated: () => void }) {
  const [values, setValues] = useState({ alt: item.alt, caption: item.caption, source: item.source });
  const [version, setVersion] = useState(item.version);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const detail = useQuery({ queryKey: ["media", "details", item.id], queryFn: () => apiRequest<{ item: MediaInfo; references: MediaReference[] }>(`/api/admin/media/${item.id}`) });
  useEffect(() => { if (detail.data) setVersion(detail.data.item.version); }, [detail.data]);
  const save = useMutation({ mutationFn: () => apiRequest<{ item: MediaInfo }>(`/api/admin/media/${item.id}`, { method: "PATCH", body: JSON.stringify({ expectedVersion: version, values }) }) });
  return <>{(detail.data?.item.state ?? item.state) === "ready" && <div className="media-detail-image"><img src={mediaUrl(item.id)} alt={values.alt || item.originalName} /></div>}<form onSubmit={event => { event.preventDefault(); setError(""); setSaved(false); void save.mutateAsync().then(result => { setVersion(result.item.version); setSaved(true); updated(); }).catch(failure => setError(failure.message)); }}><div className="media-metadata-fields">{(["alt", "caption", "source"] as const).map((field, index) => <label key={field} className="form-field">{["默认描述", "默认图注", "来源链接"][index]}<input value={values[field]} maxLength={field === "alt" ? 300 : 500} onChange={event => setValues(value => ({ ...value, [field]: event.target.value }))} /></label>)}</div><p className="muted media-note">默认说明仅用于下次插入，已有文章和小记不会被修改。</p>{error && <p className="error" role="alert">{error}</p>}<div className="management-form-actions"><button className="btn btn-primary" disabled={save.isPending || (detail.data?.item.state ?? item.state) !== "ready"}>保存媒体信息</button>{saved && <span role="status">已保存</span>}<a href={mediaUrl(item.id)} target="_blank" rel="noopener">打开原图</a></div></form>
    <MediaRepairTools item={detail.data?.item ?? item} updated={updated} />
    <section className="media-references"><h3>引用位置</h3>{detail.data?.references.map((reference, index) => <p key={index}><span>{reference.scope}{reference.revision ? ` · 第${reference.revision}版` : ""} </span><Link href={reference.kind === "article" ? `/admin/posts/${reference.id}/edit` : reference.kind === "moment" ? "/admin/moments" : "/admin/settings"}>{reference.title}</Link></p>)}{detail.data && !detail.data.references.length && <p className="muted">暂无引用</p>}{detail.error && <p className="error" role="alert">{detail.error.message}</p>}</section>
  </>;
}
export function MediaWorkspace({ initial }: { initial: MediaList }) {
  const client = useQueryClient();
  const [page, setPage] = useState(1), [recycled, setRecycled] = useState(false), [keyword, setKeyword] = useState("");
  const [selected, setSelected] = useState<MediaInfo | null>(null), [pending, setPending] = useState<MediaInfo | null>(null);
  const [error, setError] = useState("");
  const query = useQuery({ queryKey: ["media", "library", page, recycled, keyword], queryFn: () => apiRequest<MediaList>(`/api/admin/media?page=${page}&recycled=${recycled ? 1 : 0}&q=${encodeURIComponent(keyword)}`), initialData: page === 1 && !recycled && !keyword ? initial : undefined });
  const change = useMutation({ mutationFn: (item: MediaInfo) => apiRequest(`/api/admin/media/${item.id}`, { method: item.state === "recycled" ? "PATCH" : "DELETE", body: JSON.stringify({ expectedVersion: item.version, ...(item.state === "recycled" ? { action: "restore" } : {}) }) }) });
  function refresh() { void client.invalidateQueries({ queryKey: ["media"] }); }
  // Upload by button, by pasting anywhere on the page, or by dropping files onto it.
  const uploader = useUploadFiles(() => { setPage(1); setRecycled(false); refresh(); });
  const [dropping, setDropping] = useState(false);
  usePageImagePaste(files => { if (!selected && !pending) void uploader.files(files); });
  return <section className="management-workspace media-drop-zone" data-dropping={dropping || undefined} data-drop-hint="松开即可上传图片" {...dropZone(uploader, setDropping)} onPaste={undefined}><div className="admin-page-heading"><div><h1>媒体库</h1><p className="admin-page-description">本机文件 · 原图保留</p></div><UploadControl uploader={uploader} primary className="in-heading" /></div>
    <div className="media-library-filters"><label className="form-field">搜索文件名<input type="search" value={keyword} onChange={event => { setKeyword(event.target.value); setPage(1); }} /></label><div className="view-switch" role="group" aria-label="媒体视图"><button aria-pressed={!recycled} onClick={() => { setRecycled(false); setPage(1); }}>全部图片</button><button aria-pressed={recycled} onClick={() => { setRecycled(true); setPage(1); }}>回收站</button></div><span className="media-quota" title="已用 / 额度">已用 {bytesLabel(query.data?.usedBytes ?? 0)} / {bytesLabel(query.data?.quotaBytes ?? initial.quotaBytes)}</span></div>
    {(error || query.error) && <p className="error" role="alert">{error || query.error?.message}</p>}
    <div className="media-library-grid">{query.data?.items.map(item => <article className="media-card" key={item.id}><button className="media-card-preview" aria-label={`查看 ${item.originalName}`} onClick={() => setSelected(item)}>{item.state === "ready" ? <img src={mediaUrl(item.id, "thumb")} alt={item.alt || item.originalName} width={320} height={320} /> : <span>{item.state === "processing" ? "上传未完成" : item.state === "failed" ? "上传失败" : "已回收"}</span>}</button><p className="media-card-name">{item.originalName}</p><div className="media-card-meta"><span>{item.width} × {item.height}</span><span>{bytesLabel(item.bytes)}</span></div><div className="media-card-actions"><span title={item.references ? "包括草稿、历史版本、小记和关于页" : undefined}>{item.references ? `${item.references} 处在用` : "未被使用"}</span><button className={`btn-row${item.state === "recycled" ? "" : " danger"}`} disabled={item.references > 0 || change.isPending} title={item.references ? "仍有文章或小记在用（含历史版本），不能回收" : ""} onClick={() => setPending(item)}>{item.state === "recycled" ? "恢复" : item.references > 0 ? "回收（在用）" : "回收"}</button></div></article>)}</div>
    {!query.isFetching && !query.data?.items.length && <p className="admin-empty-card">{recycled ? "回收站是空的。" : "还没有图片。点右上角“上传图片”开始。"}</p>}
    {query.data && <Pager page={page} pages={query.data.pages} go={setPage} label="媒体分页" />}
    <p className="media-note muted">回收仅停止访问，不删除原图；回收站和失败文件仍计入磁盘额度。</p>
    <Dialog.Root open={!!selected} onOpenChange={value => { if (!value) setSelected(null); }}><Dialog.Portal><Dialog.Overlay className="dialog-overlay" /><Dialog.Content className="media-picker-dialog"><div className="media-dialog-heading"><Dialog.Title>{selected?.originalName}</Dialog.Title><Dialog.Close asChild><button className="text-button quiet">关闭</button></Dialog.Close></div><Dialog.Description className="sr-only">编辑媒体默认说明及检查文章和小记的引用位置。</Dialog.Description>{selected && <MediaDetails key={selected.id} item={selected} updated={refresh} />}</Dialog.Content></Dialog.Portal></Dialog.Root>
    <Dialog.Root open={!!pending} onOpenChange={value => { if (!value && !change.isPending) setPending(null); }}><Dialog.Portal><Dialog.Overlay className="dialog-overlay" /><Dialog.Content className="confirm-dialog"><Dialog.Title>{pending?.state === "recycled" ? "恢复图片" : "回收图片"}</Dialog.Title><Dialog.Description>仅能回收没有任何引用的图片。原图与派生尺寸会保留，不执行永久删除。</Dialog.Description><p>{pending?.originalName}</p><div className="dialog-actions"><Dialog.Close asChild><button className="btn btn-secondary" disabled={change.isPending}>取消</button></Dialog.Close><button className={`btn ${pending?.state === "recycled" ? "btn-primary" : "btn-danger"}`} disabled={change.isPending} onClick={() => { if (pending) void change.mutateAsync(pending).then(() => { setPending(null); refresh(); }).catch(failure => { setError(failure.message); setPending(null); }); }}>确认</button></div></Dialog.Content></Dialog.Portal></Dialog.Root>
  </section>;
}
