"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api-client";
import type { ArticleListItem } from "@/lib/content";
import type { ImportSummary, ImportResult } from "@/lib/transfer";

/** Import and batch export, opened from "导入与导出" beside "新建文章". It sits under the page heading,
 *  above the filters and the list. While closed it stays mounted (hidden), so chosen files and a checked
 *  import plan survive closing and reopening. */
export function ContentTransfer({ id, articles, hidden, onClose }: { id: string; articles: ArticleListItem[]; hidden: boolean; onClose: () => void }) {
  const client = useQueryClient();
  const [selected, setSelected] = useState<string[]>([]);
  const download = useMutation({ mutationFn: async (scope: string) => { const params = new URLSearchParams({ scope }); for (const item of selected) params.append("id", item); const response = await fetch(`/api/admin/transfer?${params}`); if (!response.ok) { const data = await response.json(); throw new Error(data.error?.message ?? "导出失败。"); } const url = URL.createObjectURL(await response.blob()); const link = document.createElement("a"); link.href = url; link.download = `limpid-${scope}.tar.gz`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); } });
  const [files, setFiles] = useState<File[]>([]), [plan, setPlan] = useState<ImportSummary | null>(null), [result, setResult] = useState<ImportResult | null>(null), [error, setError] = useState("");
  const prepare = useMutation({ mutationFn: async () => { const form = new FormData(); for (const file of files) form.append("files", file); const response = await fetch("/api/admin/transfer", { method: "POST", body: form }); const body = await response.json(); if (!response.ok) throw new Error(body.error?.message ?? "读取导入文件失败。"); return body as ImportSummary; } });
  const commit = useMutation({ mutationFn: () => apiRequest<ImportResult>("/api/admin/transfer", { method: "POST", body: JSON.stringify({ id: plan!.id, digest: plan!.digest, confirmDraftOnly: true }) }) });
  return <section id={id} className="content-transfer" hidden={hidden} aria-labelledby={`${id}-title`}>
    <div className="content-transfer-heading"><h2 id={`${id}-title`}>导入与导出</h2><button className="text-button quiet" onClick={onClose}>收起</button></div>
    <div className="content-transfer-grid">
      <section className="transfer-export" aria-labelledby={`${id}-export`}>
        <h3 id={`${id}-export`}>导出</h3>
        <div className="transfer-actions">{(["published", "draft", "all"] as const).map((scope, index) => <button key={scope} className="btn btn-secondary btn-sm" disabled={download.isPending} onClick={() => { setError(""); void download.mutateAsync(scope).catch(failure => setError(failure.message)); }}>{["导出公开文章＋配图", "导出当前草稿＋配图", "导出草稿与公开快照"][index]}</button>)}</div>
        <details className="disclosure"><summary>选择导出文章（{selected.length || "未选择时导出全部"}）</summary><div className="export-selection">{articles.map(item => <label key={item.id}><input type="checkbox" checked={selected.includes(item.id)} disabled={!selected.includes(item.id) && selected.length >= 100} onChange={() => setSelected(value => value.includes(item.id) ? value.filter(entry => entry !== item.id) : [...value, item.id])} />{item.title || "未命名草稿"}</label>)}</div></details>
        <p className="muted">导出为 tar.gz，包含 Markdown、原图与校验清单；不包含账号、凭证或配置。外部图片只保留链接。单批最多 100 篇、128 MiB。</p>
      </section>
      <section className="transfer-import" aria-labelledby={`${id}-import`}>
        <h3 id={`${id}-import`}>导入</h3>
        <div className="file-field"><label className="btn btn-secondary btn-sm file-button">选择文件<input type="file" multiple accept=".md,.tar.gz,image/jpeg,image/png,image/webp" aria-label="导入 Markdown 与配图或 tar.gz 文件" onChange={event => { setFiles(Array.from(event.target.files ?? [])); setPlan(null); setResult(null); setError(""); }} /></label><span>{files.length ? files.map(file => file.name).join("、") : "未选择文件"}</span>{files.length > 0 && <button className="btn btn-secondary btn-sm" disabled={prepare.isPending || commit.isPending} onClick={() => { setError(""); void prepare.mutateAsync().then(setPlan).catch(failure => setError(failure.message)); }}>{prepare.isPending ? "检查中…" : "检查导入内容"}</button>}</div>
        <p className="muted">选择 Markdown 文件和它用到的配图，或之前导出的 tar.gz。先检查再确认，只导入为草稿，不覆盖现有文章，也不会发布。</p>
        {plan && <div className="import-plan"><p>{plan.articles.length} 篇文章、{plan.media} 张配图；将新增 {plan.taxonomy} 个分类/标签。同名地址新增后缀，不覆盖现有文章。</p><ul>{plan.articles.map((item, index) => <li key={index}>{item.title || "无标题"} · <span className="mono">{item.slug}</span>{item.renamed ? "（同名已避让）" : ""}</li>)}</ul>{plan.warnings.map(text => <p key={text} className="muted">{text}</p>)}<button className="btn btn-primary btn-sm" disabled={commit.isPending || !!result} onClick={() => { setError(""); void commit.mutateAsync().then(value => { setResult(value); void client.invalidateQueries({ queryKey: ["admin-posts"] }); }).catch(failure => setError(`${failure.message} 暂存文件仍保留，可修正问题后重试确认；不会自动发布。`)); }}>确认仅导入为草稿</button></div>}
        {result && <p className="transfer-result" role="status">已导入 {result.articleIds.length} 篇新草稿。{result.articleIds[0] && <Link href={`/admin/posts/${result.articleIds[0]}/edit`}>打开首篇检查</Link>} · 未自动发布。</p>}
        <details className="disclosure"><summary>frontmatter 格式</summary><pre>{'---\ntitle: "文章标题"\nslug: "stable-address"\ncategory: "design"\ntags: ["web", "markdown"]\npinned: false\npublishedAt: null\n---\n\n正文'}</pre><p className="muted">仅支持上述单行属性。图片路径须有随包配图；不解析可执行 YAML、MDX 或任意 HTML。导入暂存与失败文件不自动清理。</p></details>
      </section>
    </div>
    {error && <p className="error transfer-error" role="alert">{error}</p>}
  </section>;
}
