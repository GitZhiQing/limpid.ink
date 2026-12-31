"use client";

import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import * as Dialog from "@/components/ui/dialog";
import { Icon } from "@/components/icon";
import { apiRequest } from "@/lib/api-client";
import { draftSchema, type DraftInput, type ArticleData, type RevisionData } from "@/lib/content";
import type { MergePlan } from "@/lib/revision-diff";
import { MarkdownPreview } from "./markdown-preview";
import type { Taxonomy } from "@/lib/content";

type Preview = { current: ArticleData; base: RevisionData; plan: MergePlan };
export function ArticleMerge({ id, baseRevisionId, localDraft, taxonomy, saved, close }: { id: string; baseRevisionId: string; localDraft: DraftInput; taxonomy: Taxonomy; saved: (article: ArticleData) => void; close: () => void }) {
  const [preview, setPreview] = useState<Preview | null>(null), [draft, setDraft] = useState(localDraft), [resolved, setResolved] = useState<Record<string, boolean>>({}), [error, setError] = useState("");
  const load = useMutation({ mutationFn: () => apiRequest<Preview>(`/api/admin/posts/${id}/merge`, { method: "POST", body: JSON.stringify({ action: "preview", baseRevisionId, localDraft }) }) });
  const save = useMutation({ mutationFn: () => apiRequest<ArticleData>(`/api/admin/posts/${id}/merge`, { method: "POST", body: JSON.stringify({ action: "save", baseRevisionId, expectedVersion: preview!.current.version, draft: draftSchema.parse(draft), confirm: true }) }) });
  useEffect(() => { let active = true; void load.mutateAsync().then(value => { if (active) { setPreview(value); setDraft(value.plan.draft); setResolved({}); } }).catch(failure => { if (active) setError(failure.message); }); return () => { active = false; }; }, []);
  const conflicts = preview?.plan.parts.filter(part => part.kind === "conflict") ?? [];
  const unresolved = conflicts.some(part => !resolved[`part-${part.id}`]) || preview?.plan.fields.some(field => !resolved[`field-${field.key}`]);
  function choosePart(id: number, text: string, lines: string[]) {
    if (!preview) return;
    const parts = preview.plan.parts.map(part => part.id === id ? { id: part.id, kind: "text" as const, text, lines } : part);
    setPreview({ ...preview, plan: { ...preview.plan, parts } }); setDraft(value => ({ ...value, markdown: parts.flatMap(part => part.kind === "text" ? part.lines : part.localLines).join("\n") })); setResolved(value => ({ ...value, [`part-${id}`]: true }));
  }
  return <Dialog.Root open onOpenChange={value => { if (!value && !save.isPending) close(); }}><Dialog.Content variant="merge">
    <div className="lk-dialog-head"><Dialog.Title>合并版本冲突</Dialog.Title><Dialog.Close asChild><button type="button" className="lk-icon-button" aria-label="取消合并" disabled={save.isPending}><Icon name="close" /></button></Dialog.Close></div>
    <div className="lk-dialog-body"><Dialog.Description asChild><p className="merge-lead">基于共同版本比较本地输入与最新服务器草稿。非重叠修改可组合，重叠内容和属性须明确选择；确认后保存为新草稿，不发布。</p></Dialog.Description>
    {load.isPending && <p role="status">正在读取三个真实版本…</p>}{error && <p className="error" role="alert">{error}</p>}
    {preview && <><p className="muted">共同版本第 {preview.base.number} 版 · 服务器草稿第 {preview.current.draft.number} 版</p>{conflicts.map(part => part.kind === "conflict" && <section className="merge-conflict" key={part.id}><h3>正文冲突 {part.id + 1}</h3><div className="merge-options"><div><p>本地输入</p><pre>{part.local}</pre><button className="text-button" onClick={() => choosePart(part.id, part.local, part.localLines)}>采用此处本地</button></div><div><p>服务器输入</p><pre>{part.server}</pre><button className="text-button" onClick={() => choosePart(part.id, part.server, part.serverLines)}>采用此处服务器</button></div><details className="disclosure"><summary>共同基础</summary><pre>{part.base}</pre><button className="text-button" onClick={() => choosePart(part.id, part.base, part.baseLines)}>保留共同基础</button></details></div></section>)}{preview.plan.fields.map(field => <div className="merge-field" key={field.key}><p>属性冲突：{field.key} · 本地 {JSON.stringify(field.local)} / 服务器 {JSON.stringify(field.server)}</p><button className="text-button" onClick={() => { setDraft(value => ({ ...value, [field.key]: field.local })); setResolved(value => ({ ...value, [`field-${field.key}`]: true })); }}>采用本地属性</button><button className="text-button" onClick={() => { setDraft(value => ({ ...value, [field.key]: field.server })); setResolved(value => ({ ...value, [`field-${field.key}`]: true })); }}>采用服务器属性</button>{resolved[`field-${field.key}`] && <span className="muted">已选择</span>}</div>)}
    <label className="form-field">合并后 Markdown<textarea aria-label="合并后 Markdown" value={draft.markdown} readOnly={!!unresolved || save.isPending} rows={12} onChange={event => setDraft(value => ({ ...value, markdown: event.target.value }))} /></label><details className="disclosure-section"><summary>预览合并结果</summary><MarkdownPreview draft={draft} taxonomy={taxonomy} composing={false} enabled publishedAt={preview.current.firstPublishedAt} /></details><div className="dialog-actions"><span className="muted">{unresolved ? "还有未选择的冲突。" : "公开版保持不变。"}</span><button type="button" className="btn btn-primary" disabled={save.isPending || !!unresolved} onClick={() => { setError(""); void save.mutateAsync().then(saved).catch(failure => setError(`${failure.message} 本地输入仍保留；如服务器再次变化，请取消后重新比较。`)); }}>确认保存合并草稿</button></div></>}
    </div>
  </Dialog.Content></Dialog.Root>;
}
