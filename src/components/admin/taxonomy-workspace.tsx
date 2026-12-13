"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery } from "@tanstack/react-query";
import * as Dialog from "@radix-ui/react-dialog";
import { apiRequest } from "@/lib/api-client";
import { type TaxonomyUsage } from "@/lib/management";
import { type TaxonomyOverview as ManagedTaxonomy, type Term as ManagedTaxonomyItem } from "@/lib/taxonomy";
import { Checklist, PageHeading } from "./admin-page";
import { OpenButton, PaneHead, PaneSection, SplitView, useSelection, type Selection } from "./ui/detail-pane";
import { overviewKey } from "./shell/sidebar";
import { useQueryClient } from "@tanstack/react-query";

type Kind = "category" | "tag";
const word = (kind: Kind) => kind === "category" ? "分类" : "标签";
const listOf = (data: ManagedTaxonomy, kind: Kind) => kind === "category" ? data.categories : data.tags;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const NEW = "taxonomy:new";
// Plain wording: how many public articles use it, and whether drafts or history still do.
function usage(item: ManagedTaxonomyItem) {
  if (!item.references) return <span className="usage-unused">未被使用</span>;
  if (item.publicCount) return `${item.publicCount} 篇公开文章在用`;
  return <span className="cell-muted">仅草稿或历史版本在用</span>;
}

export function TaxonomyWorkspace({ initial, initialItem }: { initial: ManagedTaxonomy; initialItem: string | null }) {
  const client = useQueryClient();
  const [data, setStoredData] = useState(initial);
  const steps = [...data.categories.map(item => `category:${item.id}`), ...data.tags.map(item => `tag:${item.id}`)];
  const selection = useSelection(initialItem, steps);
  // Names and counts show in the sidebar too.
  const setData = (next: ManagedTaxonomy) => { setStoredData(next); void client.invalidateQueries({ queryKey: overviewKey }); };
  async function refresh() { setData(await apiRequest<ManagedTaxonomy>("/api/admin/taxonomy?full=1")); }
  const openKey = selection.open;
  const found = (["category", "tag"] as const).flatMap(kind => listOf(data, kind).map(item => ({ kind, item }))).find(entry => `${entry.kind}:${entry.item.id}` === openKey) ?? null;
  const row = selection.row;
  const list = <>
    <PageHeading title="分类与标签">
      <button className="btn btn-primary" aria-expanded={openKey === NEW} onClick={() => selection.show(NEW)}>新增</button>
    </PageHeading>
    <div className="admin-split">{(["category", "tag"] as const).map(kind => <section key={kind} className="admin-card table-card" aria-labelledby={`taxonomy-${kind}`}>
      <div className="card-heading"><h2 id={`taxonomy-${kind}`}>{word(kind)}</h2><div className="card-heading-aside">{listOf(data, kind).length} 项 · {kind === "category" ? "每篇文章最多一个" : "每篇文章可以有多个"}</div></div>
      {listOf(data, kind).length > 0 && <table className="data-table taxonomy-table">
        <thead><tr><th scope="col">名称</th><th scope="col">网址名</th><th scope="col">在用</th><th scope="col"><span className="sr-only">详情</span></th></tr></thead>
        <tbody>{listOf(data, kind).map(item => <tr key={item.id} {...row(`${kind}:${item.id}`)}>
          <td className="cell-fill taxonomy-name">{kind === "tag" && <span className="tag-hash" aria-hidden="true">#</span>}{item.name}</td>
          <td className="cell-date">/{item.slug}</td>
          <td className="cell-nowrap" title={item.references ? `被 ${item.references} 个文章版本（含草稿和历史版本）使用` : undefined}>{usage(item)}</td>
          <td className="cell-actions"><OpenButton selection={selection} item={`${kind}:${item.id}`} label={`${word(kind)}“${item.name}”详情`} /></td>
        </tr>)}</tbody>
      </table>}
      {!listOf(data, kind).length && <p className="data-table-empty">暂无{word(kind)}。</p>}
    </section>)}</div>
  </>;
  return <section className="management-workspace">
    <SplitView selection={selection} list={list} label={openKey === NEW ? "新增分类或标签" : found ? `${word(found.kind)}“${found.item.name}”详情` : undefined}>
      {openKey === NEW && <CreatePane selection={selection} data={data} created={async (kind, id) => { await refresh(); selection.show(`${kind}:${id}`); }} />}
      {found && <ItemPane key={`${found.kind}:${found.item.id}`} selection={selection} kind={found.kind} item={found.item} updated={setData} />}
    </SplitView>
  </section>;
}

/** Create a category or tag. The address name is checked as it is typed: its format and whether the same
 *  kind already uses it. */
function CreatePane({ selection, data, created }: { selection: Selection; data: ManagedTaxonomy; created: (kind: Kind, id: string) => Promise<void> }) {
  const { close, guard } = selection;
  const [kind, setKind] = useState<Kind>("category");
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [error, setError] = useState("");
  const create = useMutation({ mutationFn: () => apiRequest<{ id: string }>("/api/admin/taxonomy", { method: "POST", body: JSON.stringify({ kind, name: name.trim(), slug: slug.trim() }) }) });
  const value = slug.trim();
  const pattern = SLUG.test(value) && value.length <= 100;
  const taken = listOf(data, kind).some(item => item.slug === value);
  const ok = !!name.trim() && pattern && !taken;
  const dirty = !!name || !!slug;
  useEffect(() => { guard(dirty ? () => window.confirm("新增的内容还没创建，确定放弃？") : null); return () => guard(null); }, [dirty, guard]);
  async function submit(event: React.FormEvent) {
    event.preventDefault(); if (!ok) return; setError("");
    try { const item = await create.mutateAsync(); guard(null); await created(kind, item.id); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "创建失败。"); }
  }
  return <>
    <form id="taxonomy-create" onSubmit={submit}>
      <PaneHead title={`新增${word(kind)}`} />
      <PaneSection title="类型">
        <div className="view-switch" role="group" aria-label="类型"><button type="button" aria-pressed={kind === "category"} onClick={() => setKind("category")}>分类</button><button type="button" aria-pressed={kind === "tag"} onClick={() => setKind("tag")}>标签</button></div>
        <p className="lk-note">{kind === "category" ? "每篇文章最多属于一个分类，适合大的栏目。" : "每篇文章可以有多个标签，适合具体的话题。"}</p>
      </PaneSection>
      <PaneSection title="名称">
        <label className="sr-only" htmlFor="taxonomy-name">名称</label>
        <input id="taxonomy-name" value={name} onChange={event => setName(event.target.value)} required maxLength={40} placeholder={kind === "category" ? "如：设计" : "如：排版"} />
        <p className="lk-note">显示在文章页和归档里，以后随时可改。</p>
      </PaneSection>
      <PaneSection title="网址名（英文）">
        <label className="sr-only" htmlFor="taxonomy-slug">网址名（英文）</label>
        <input id="taxonomy-slug" className="mono" value={slug} onChange={event => setSlug(event.target.value)} required maxLength={100} autoCapitalize="none" spellCheck={false} placeholder={kind === "category" ? "如：design" : "如：typography"} aria-describedby="taxonomy-slug-checks" />
        <Checklist id="taxonomy-slug-checks" items={[{ ok: pattern, text: "只用小写字母、数字和单个连字符" }, { ok: !!value && !taken, text: taken ? `已经有${word(kind)}在用“${value}”` : "没有和已有的重复" }]} />
        <p className="lk-note">归档链接会是 <code>/archive?{kind}={value || "…"}</code>。<b>创建后不能改</b>，这样分享出去的链接一直有效；名称可以随时改。</p>
      </PaneSection>
      {error && <PaneSection><p className="error" role="alert">{error}</p></PaneSection>}
      <div className="lk-pane-footer"><button type="button" className="btn btn-secondary btn-sm" onClick={close}>取消</button><button type="submit" className="btn btn-primary btn-sm" disabled={!ok || create.isPending}>{create.isPending ? "创建中…" : `创建${word(kind)}`}</button></div>
    </form>
  </>;
}

/** One category or tag: rename, why the address name is fixed, the articles that use it, and deleting. */
function ItemPane({ selection, kind, item, updated }: { selection: Selection; kind: Kind; item: ManagedTaxonomyItem; updated: (data: ManagedTaxonomy) => void }) {
  const { close, guard } = selection;
  const [name, setName] = useState(item.name);
  const [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [deleting, setDeleting] = useState(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const used = useQuery({ queryKey: ["taxonomy", "usage", kind, item.id, item.version], queryFn: () => apiRequest<{ items: TaxonomyUsage[] }>(`/api/admin/taxonomy/${item.id}?kind=${kind}`), enabled: item.references > 0 });
  const reload = () => apiRequest<ManagedTaxonomy>("/api/admin/taxonomy?full=1");
  const rename = useMutation({ mutationFn: async () => { await apiRequest(`/api/admin/taxonomy/${item.id}`, { method: "PATCH", body: JSON.stringify({ kind, name: name.trim(), expectedVersion: item.version }) }); return reload(); } });
  const remove = useMutation({ mutationFn: async () => { await apiRequest(`/api/admin/taxonomy/${item.id}`, { method: "DELETE", body: JSON.stringify({ kind }) }); return reload(); } });
  const dirty = name.trim() !== item.name;
  useEffect(() => { guard(dirty ? () => window.confirm("新名称还没保存，确定放弃？") : null); return () => guard(null); }, [dirty, guard]);
  return <>
    <PaneHead eyebrow={word(kind)} title={<>{kind === "tag" && <span className="tag-hash" aria-hidden="true">#</span>}{item.name}</>} sub={`/archive?${kind}=${item.slug}`} />
    {error && <PaneSection><p className="error" role="alert">{error}</p></PaneSection>}
    <PaneSection title="名称">
      <form className="inline-form" onSubmit={event => { event.preventDefault(); if (!dirty || !name.trim()) return; setError(""); setNotice(""); void rename.mutateAsync().then(result => { guard(null); updated(result); setNotice("名称已修改。"); }).catch(failure => setError(failure instanceof Error ? failure.message : "修改失败。")); }}>
        <label className="sr-only" htmlFor="taxonomy-rename">名称</label>
        <input id="taxonomy-rename" value={name} onChange={event => { setName(event.target.value); setNotice(""); }} maxLength={40} disabled={rename.isPending} />
        <button className="btn btn-secondary" disabled={!dirty || !name.trim() || rename.isPending}>{rename.isPending ? "保存中…" : "改名"}</button>
      </form>
      <p className="lk-note">{notice ? <span role="status">{notice}</span> : "随时可改。文章页和归档里显示的就是这个名字，链接不变。"}</p>
    </PaneSection>
    <PaneSection title="网址名">
      <p><code className="mono">{item.slug}</code> · 已固定</p>
      <p>归档的筛选链接用它，例如 <code>/archive?{kind}={item.slug}</code>。创建后不能改，这样已经分享出去的链接不会失效。</p>
    </PaneSection>
    <PaneSection title="在用的文章" aside={item.references ? `${item.references} 个文章版本` : undefined}>
      {!item.references && <p>没有任何文章（包括草稿和历史版本）用到它。</p>}
      {used.isPending && item.references > 0 && <p role="status">正在读取…</p>}
      {used.error && <p className="error" role="alert">{used.error.message}</p>}
      {used.data && <ul className="plain-list">{used.data.items.map(entry => <li key={entry.id}><span className="list-label">{entry.scope}</span><Link href={entry.scope === "回收站" ? "/admin/trash" : `/admin/posts/${entry.id}`}>{entry.title}</Link></li>)}</ul>}
    </PaneSection>
    <PaneSection title="删除">
      <p>{item.references ? "还有文章版本在用，不能删除。先在这些文章里换掉它；历史版本也算在用，可以只改名。" : "没有任何文章在用，可以删除。删除后不能恢复。"}</p>
      <button ref={trigger} className="text-button danger" disabled={item.references > 0} title={item.references ? "仍有文章（含草稿或历史版本）在用，不能删除" : undefined} onClick={() => setDeleting(true)}>{item.references > 0 ? "删除（在用）" : "删除…"}</button>
    </PaneSection>
    <Dialog.Root open={deleting} onOpenChange={open => { if (!open && !remove.isPending) setDeleting(false); }}><Dialog.Portal><Dialog.Overlay className="dialog-overlay" /><Dialog.Content className="confirm-dialog" onCloseAutoFocus={event => { event.preventDefault(); trigger.current?.focus(); }}>
      <Dialog.Title>删除{word(kind)}</Dialog.Title>
      <Dialog.Description>删除后不能恢复。只有没有任何文章（包括草稿和历史版本）在用的项目才能删除。</Dialog.Description>
      <p className="publish-object"><strong>{item.name}</strong><span className="mono">{item.slug}</span></p>
      <div className="dialog-actions"><Dialog.Close asChild><button className="btn btn-secondary" disabled={remove.isPending}>取消</button></Dialog.Close><button className="btn btn-danger" disabled={remove.isPending} onClick={() => { setError(""); void remove.mutateAsync().then(result => { setDeleting(false); guard(null); close(); updated(result); }).catch(failure => { setError(failure.message); setDeleting(false); }); }}>{remove.isPending ? "删除中…" : "确认删除"}</button></div>
    </Dialog.Content></Dialog.Portal></Dialog.Root>
  </>;
}
