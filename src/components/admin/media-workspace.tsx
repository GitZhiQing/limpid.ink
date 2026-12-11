"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as Dialog from "@radix-ui/react-dialog";
import { apiRequest } from "@/lib/api-client";
import { bytesLabel, mediaUrl, type MediaInfo, type MediaList, type MediaReference, type MediaView } from "@/lib/media";
import { UploadControl, dropZone, usePageImagePaste, useUploadFiles } from "./media-picker";
import { MediaRepairTools } from "./media-repair-tools";
import { Drawer, DrawerButton, DrawerHead, DrawerProvider, DrawerSection, useDrawer, useDrawerRow } from "./admin-drawer";
import { FilterChips, PageHeading, Toolbar } from "./admin-page";
import { SimplePager } from "./posts-workspace";

const uploaded = (value: string) => new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value)).replaceAll("/", ".");
const stateLabels = { processing: "上传未完成", failed: "上传失败", recycled: "已回收", ready: "" } as const;
const href = (reference: MediaReference) => reference.kind === "article" ? `/admin/posts/${reference.id}/edit` : reference.kind === "moment" ? `/admin/moments?item=moment:${reference.id}` : "/admin/settings";

export function MediaWorkspace({ initial, initialItem }: { initial: MediaList; initialItem: string | null }) {
  return <DrawerProvider initial={initialItem}><Media initial={initial} /></DrawerProvider>;
}

function Media({ initial }: { initial: MediaList }) {
  const client = useQueryClient();
  const drawer = useDrawer();
  const [page, setPage] = useState(1), [view, setView] = useState<MediaView>("all"), [keyword, setKeyword] = useState("");
  const query = useQuery({ queryKey: ["media", "library", page, view, keyword], queryFn: () => apiRequest<MediaList>(`/api/admin/media?page=${page}&view=${view}&q=${encodeURIComponent(keyword)}`), initialData: page === 1 && view === "all" && !keyword ? initial : undefined, placeholderData: previous => previous });
  function refresh() { void client.invalidateQueries({ queryKey: ["media"] }); }
  // Upload by button, by pasting anywhere on the page, or by dropping files onto it.
  const uploader = useUploadFiles(() => { setPage(1); if (view !== "all") setView("all"); refresh(); });
  const [dropping, setDropping] = useState(false);
  usePageImagePaste(files => { if (!document.querySelector("[role=dialog]")) void uploader.files(files); });
  const row = useDrawerRow();
  const data = query.data ?? initial;
  const counts = data.counts ?? { all: data.total, unused: 0, recycled: 0 };
  const items = query.data?.items ?? [];
  // The open image may sit on another page of the list; fetch it by id then.
  const openId = drawer.open?.startsWith("media:") ? drawer.open.slice(6) : null;
  const listed = items.find(item => item.id === openId);
  const share = Math.min(100, Math.round((data.usedBytes / data.quotaBytes) * 1000) / 10);
  return <section className="management-workspace media-drop-zone" data-dropping={dropping || undefined} data-drop-hint="松开即可上传图片" {...dropZone(uploader, setDropping)} onPaste={undefined}>
    <PageHeading title="媒体库" summary="原图保留 · 可直接粘贴或拖入，单张 10 MiB"><UploadControl uploader={uploader} primary className="in-heading" /></PageHeading>
    <Toolbar>
      <label className="sr-only" htmlFor="media-search">搜索文件名</label>
      <input id="media-search" type="search" placeholder="搜索文件名" value={keyword} onChange={event => { setKeyword(event.target.value); setPage(1); }} />
      <FilterChips<MediaView> label="媒体视图" value={view} onChange={next => { setView(next); setPage(1); }}
        options={[{ value: "all", label: "全部", count: counts.all }, { value: "unused", label: "未被使用", count: counts.unused }]}
        trailing={{ value: "recycled", label: "回收站", count: counts.recycled }} />
      <span className="media-quota" title="已用 / 额度：原图、派生图、回收站和失败的文件都计入">已用 {bytesLabel(data.usedBytes)} / {bytesLabel(data.quotaBytes)}<span className="quota-bar" aria-hidden="true"><span style={{ width: `${Math.max(share, 1)}%` }} /></span></span>
    </Toolbar>
    {query.error && <p className="error" role="alert">{query.error.message}</p>}
    {items.length > 0 && <div className="media-library-grid">{items.map(item => <article className="media-card" key={item.id} {...row(`media:${item.id}`)}>
      <div className="media-card-preview">
        {item.state === "ready" ? <img src={mediaUrl(item.id, "thumb")} alt={item.alt || item.originalName} width={320} height={320} loading="lazy" /> : <span>{stateLabels[item.state]}</span>}
        <span className="media-card-use" data-unused={!item.references || undefined} title={item.references ? "包括草稿、历史版本、小记和关于页" : undefined}>{item.references ? `${item.references} 处在用` : "未被使用"}</span>
      </div>
      <div className="media-card-info">
        <p className="media-card-name" title={item.originalName}>{item.originalName}</p>
        <p className="media-card-meta">{item.width} × {item.height} · {bytesLabel(item.bytes)}</p>
      </div>
      <DrawerButton drawerKey={`media:${item.id}`} label={`查看 ${item.originalName}`} className="media-card-open"><span className="sr-only">查看与编辑</span></DrawerButton>
    </article>)}</div>}
    {!query.isFetching && !items.length && <p className="admin-empty-card">{view === "recycled" ? "回收站是空的。" : view === "unused" ? "所有图片都有地方在用。" : keyword ? "没有匹配的图片。" : "还没有图片。点右上角“上传图片”开始，或直接粘贴、拖入。"}</p>}
    {data.pages > 1 && <div className="media-pager"><SimplePager label="媒体分页" page={page} pages={data.pages} go={setPage} /></div>}
    <p className="media-note muted">{view === "unused" ? "这些图片没有被任何文章（含草稿和历史版本）、小记或关于页用到，可以回收。" : "点图片在右侧查看和编辑；开着时可以直接点下一张。回收只停止访问，不删除原图；回收站和失败的文件仍计入额度。"}</p>
    {openId && <MediaDrawer key={openId} id={openId} listed={listed ?? null} steps={items.map(item => `media:${item.id}`)} updated={refresh} />}
  </section>;
}

/** One image's drawer: the default description used for new insertions, where it is used, recycling,
 *  and the file check. Unsaved description edits ask before the drawer moves on. */
function MediaDrawer({ id, listed, steps, updated }: { id: string; listed: MediaInfo | null; steps: string[]; updated: () => void }) {
  const { close, guard } = useDrawer();
  const detail = useQuery({ queryKey: ["media", "details", id], queryFn: () => apiRequest<{ item: MediaInfo; references: MediaReference[] }>(`/api/admin/media/${id}`) });
  const item = detail.data?.item ?? listed;
  const [values, setValues] = useState<{ alt: string; caption: string; source: string } | null>(listed ? { alt: listed.alt, caption: listed.caption, source: listed.source } : null);
  const [error, setError] = useState(""), [saved, setSaved] = useState(false), [pending, setPending] = useState(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  useEffect(() => { if (detail.data && !values) setValues({ alt: detail.data.item.alt, caption: detail.data.item.caption, source: detail.data.item.source }); }, [detail.data, values]);
  const dirty = !!item && !!values && (values.alt !== item.alt || values.caption !== item.caption || values.source !== item.source);
  useEffect(() => { guard(dirty ? () => window.confirm("图片说明还没保存，确定放弃修改？") : null); return () => guard(null); }, [dirty, guard]);
  const save = useMutation({ mutationFn: () => apiRequest<{ item: MediaInfo }>(`/api/admin/media/${id}`, { method: "PATCH", body: JSON.stringify({ expectedVersion: item!.version, values }) }) });
  const change = useMutation({ mutationFn: () => apiRequest(`/api/admin/media/${id}`, { method: item?.state === "recycled" ? "PATCH" : "DELETE", body: JSON.stringify({ expectedVersion: item!.version, ...(item?.state === "recycled" ? { action: "restore" } : {}) }) }) });
  if (!item) return <Drawer kind="图片" label="图片详情" steps={steps}><DrawerSection>{detail.error ? <p className="error" role="alert">{detail.error.message}</p> : <p role="status">正在读取…</p>}</DrawerSection></Drawer>;
  const references = detail.data?.references;
  const recycled = item.state === "recycled";
  const ready = item.state === "ready";
  return <Drawer kind="图片" label={`${item.originalName} 详情`} steps={steps}>
    {ready && <div className="drawer-media"><img src={mediaUrl(item.id, "thumb")} alt={item.alt || item.originalName} /></div>}
    <DrawerHead title={item.originalName} sub={`${item.width} × ${item.height} · ${bytesLabel(item.bytes)} · 上传于 ${uploaded(item.createdAt)}`}>
      {ready && <a className="btn btn-secondary btn-sm" href={mediaUrl(item.id)} target="_blank" rel="noopener">打开原图<span aria-hidden="true"> ↗</span></a>}
      {!ready && <span className="status-badge" data-status={recycled ? "withdrawn" : "failed"}>{stateLabels[item.state]}</span>}
    </DrawerHead>
    {error && <DrawerSection><p className="error" role="alert">{error}</p></DrawerSection>}
    {ready && values && <DrawerSection title="插入时的默认说明">
      <form className="stack" onSubmit={event => { event.preventDefault(); setError(""); setSaved(false); void save.mutateAsync().then(() => { setSaved(true); updated(); return detail.refetch(); }).catch(failure => setError(failure.message)); }}>
        {(["alt", "caption", "source"] as const).map((field, index) => <label key={field} className="form-field">{["默认描述（替代文本）", "默认图注", "来源链接"][index]}<input value={values[field]} maxLength={field === "alt" ? 300 : 500} placeholder={["给看不到图片的读者，如：雨后反光的街道", "显示在图片下方，可留空", "https://"][index]} onChange={event => { setSaved(false); setValues(value => value && ({ ...value, [field]: event.target.value })); }} /></label>)}
        <p className="drawer-note">只影响以后插入的位置。已有文章和小记里的说明不会被修改。</p>
        <div className="drawer-inline-actions"><button className="btn btn-primary btn-sm" disabled={save.isPending || !dirty}>{save.isPending ? "保存中…" : "保存媒体信息"}</button>{saved && !dirty && <span role="status">已保存</span>}</div>
      </form>
    </DrawerSection>}
    <DrawerSection title="引用位置" aside={references ? `${references.length} 处` : undefined} label="引用位置">
      {detail.isPending && <p role="status">正在读取…</p>}
      {references && (references.length
        ? <ul className="plain-list">{references.map((reference, index) => <li key={index}><span className="list-label">{reference.scope}{reference.revision ? ` · 第 ${reference.revision} 版` : ""}</span><Link href={href(reference)}>{reference.title}</Link></li>)}</ul>
        : <p>没有文章、小记或关于页用到它，可以回收。</p>)}
    </DrawerSection>
    <DrawerSection title={recycled ? "恢复" : "回收"}>
      <p>{recycled ? "恢复后可以重新插入；原图和派生尺寸一直都在。" : item.references ? "还有地方在用（包括草稿和历史版本），不能回收。先在这些位置换掉它。" : "回收后停止访问，原图和派生尺寸都保留，可以从回收站恢复。"}</p>
      <button ref={trigger} className={`text-button${recycled ? "" : " danger"}`} disabled={(!recycled && item.references > 0) || change.isPending} onClick={() => setPending(true)}>{recycled ? "恢复图片…" : item.references > 0 ? "回收（在用）" : "回收图片…"}</button>
    </DrawerSection>
    <DrawerSection><MediaRepairTools item={item} updated={() => { updated(); void detail.refetch(); }} /></DrawerSection>
    <Dialog.Root open={pending} onOpenChange={value => { if (!value && !change.isPending) setPending(false); }}><Dialog.Portal><Dialog.Overlay className="dialog-overlay" /><Dialog.Content className="confirm-dialog" onCloseAutoFocus={event => { event.preventDefault(); trigger.current?.focus(); }}>
      <Dialog.Title>{recycled ? "恢复图片" : "回收图片"}</Dialog.Title>
      <Dialog.Description>{recycled ? "图片回到媒体库，可以重新插入。" : "仅能回收没有任何引用的图片。原图与派生尺寸会保留，不执行永久删除。"}</Dialog.Description>
      <p className="publish-object"><strong>{item.originalName}</strong></p>
      <div className="dialog-actions"><Dialog.Close asChild><button className="btn btn-secondary" disabled={change.isPending}>取消</button></Dialog.Close><button className={`btn ${recycled ? "btn-primary" : "btn-danger"}`} disabled={change.isPending} onClick={() => { setError(""); void change.mutateAsync().then(() => { setPending(false); updated(); close(); }).catch(failure => { setError(failure.message); setPending(false); }); }}>确认</button></div>
    </Dialog.Content></Dialog.Portal></Dialog.Root>
  </Drawer>;
}
