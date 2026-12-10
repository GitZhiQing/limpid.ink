"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import * as Dialog from "@radix-ui/react-dialog";
import { apiRequest } from "@/lib/api-client";
import { type ManagedTaxonomy, type ManagedTaxonomyItem } from "@/lib/management";

// Plain wording: how many public articles use it, and whether drafts or history still do.
function usage(item: ManagedTaxonomyItem) {
  if (!item.references) return "未被使用";
  if (item.publishedReferences) return `${item.publishedReferences} 篇公开文章在用`;
  return "仅草稿或历史版本在用";
}
function TaxonomyRow({ item, kind, updated, requestDelete }: { item: ManagedTaxonomyItem; kind: "category" | "tag"; updated: (data: ManagedTaxonomy) => void; requestDelete: () => void }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(item.name);
  const [error, setError] = useState("");
  const rename = useMutation({ mutationFn: () => apiRequest<ManagedTaxonomy>(`/api/admin/taxonomy/${item.id}`, { method: "PATCH", body: JSON.stringify({ kind, name, expectedVersion: item.version }) }) });
  return <li className="taxonomy-row"><div className="taxonomy-identity">{editing ? <form onSubmit={event => { event.preventDefault(); setError(""); void rename.mutateAsync().then(result => { updated(result); setEditing(false); }).catch(failure => setError(failure instanceof Error ? failure.message : "修改失败。")); }}><label className="form-field"><span className="sr-only">编辑 {item.name}</span><input aria-label={`编辑 ${item.name}`} value={name} onChange={event => setName(event.target.value)} maxLength={40} disabled={rename.isPending} /></label><div><button className="btn-row" type="submit" disabled={rename.isPending}>保存</button><button className="btn-row" type="button" disabled={rename.isPending} onClick={() => setEditing(false)}>取消</button></div></form> : <span className="taxonomy-name">{item.name}</span>}<span className="taxonomy-slug" title="网址名">/{item.slug}</span>{error && <p className="error" role="alert">{error}</p>}</div><span className="taxonomy-references" data-unused={!item.references || undefined} title={item.references ? `被 ${item.references} 个文章版本（含草稿和历史版本）使用` : undefined}>{usage(item)}</span>{!editing && <div className="taxonomy-row-actions"><button className="btn-row" onClick={() => { setName(item.name); setEditing(true); }}>改名</button><button className="btn-row danger" disabled={item.references > 0} title={item.references ? "仍有文章（含草稿或历史版本）在用，不能删除" : "删除此项"} onClick={requestDelete}>{item.references > 0 ? "删除（在用）" : "删除"}</button></div>}</li>;
}
export function TaxonomyWorkspace({ initial }: { initial: ManagedTaxonomy }) {
  const [data, setData] = useState(initial);
  const [kind, setKind] = useState<"category" | "tag">("category");
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState<{ item: ManagedTaxonomyItem; kind: "category" | "tag" } | null>(null);
  const create = useMutation({ mutationFn: () => apiRequest("/api/admin/taxonomy", { method: "POST", body: JSON.stringify({ kind, name, slug }) }) });
  const remove = useMutation({ mutationFn: () => apiRequest<ManagedTaxonomy>(`/api/admin/taxonomy/${pending!.item.id}`, { method: "DELETE", body: JSON.stringify({ kind: pending!.kind, expectedVersion: pending!.item.version }) }) });
  async function refresh() { setData(await apiRequest<ManagedTaxonomy>("/api/admin/taxonomy?managed=1")); }
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setError("");
    try { await create.mutateAsync(); await refresh(); setName(""); setSlug(""); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "创建失败。"); }
  }
  return <section className="management-workspace"><div className="admin-page-heading"><div><h1>分类与标签</h1><p className="admin-page-description">名称随时可改；网址名创建后固定，已发布的链接不会失效</p></div></div>
    <form className="taxonomy-add-form" onSubmit={submit}><label className="form-field">类型<select className="w-num" value={kind} onChange={event => setKind(event.target.value as "category" | "tag")}><option value="category">分类</option><option value="tag">标签</option></select></label><label className="form-field">名称<input className="w-short" value={name} onChange={event => setName(event.target.value)} required maxLength={40} placeholder="如：设计" /></label><label className="form-field">网址名（英文）<input className="w-short mono" value={slug} onChange={event => setSlug(event.target.value)} required maxLength={100} autoCapitalize="none" spellCheck={false} placeholder="如：design" /></label><button className="btn btn-primary" disabled={create.isPending}>{create.isPending ? "创建中…" : "新增"}</button></form>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="taxonomy-management-grid">{(["category", "tag"] as const).map(value => <section key={value}><div className="management-section-heading"><h2>{value === "category" ? "分类" : "标签"}</h2><span>{data[value === "category" ? "categories" : "tags"].length} 项</span></div><ul>{data[value === "category" ? "categories" : "tags"].map(item => <TaxonomyRow key={`${item.id}:${item.version}`} item={item} kind={value} updated={setData} requestDelete={() => setPending({ item, kind: value })} />)}</ul>{!data[value === "category" ? "categories" : "tags"].length && <p className="empty-state">暂无{value === "category" ? "分类" : "标签"}。</p>}</section>)}</div>
    <Dialog.Root open={!!pending} onOpenChange={open => { if (!open && !remove.isPending) setPending(null); }}><Dialog.Portal><Dialog.Overlay className="dialog-overlay" /><Dialog.Content className="confirm-dialog"><Dialog.Title>删除{pending?.kind === "category" ? "分类" : "标签"}</Dialog.Title><Dialog.Description>删除后不能恢复。只有没有任何文章（包括草稿和历史版本）在用的项目才能删除。</Dialog.Description><p>{pending?.item.name} · {pending?.item.slug}</p><div className="dialog-actions"><Dialog.Close asChild><button className="btn btn-secondary" disabled={remove.isPending}>取消</button></Dialog.Close><button className="btn btn-danger" disabled={remove.isPending} onClick={() => { setError(""); void remove.mutateAsync().then(result => { setData(result); setPending(null); }).catch(failure => { setError(failure.message); setPending(null); }); }}>{remove.isPending ? "删除中…" : "确认删除"}</button></div></Dialog.Content></Dialog.Portal></Dialog.Root>
  </section>;
}
