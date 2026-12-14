"use client";

import { useState } from "react";
import Link from "next/link";
import * as Dialog from "@radix-ui/react-dialog";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api-client";
import type { ArticleListItem } from "@/lib/content";
import type { ImportSummary, ImportResult } from "@/lib/transfer";
import { overviewKey } from "../shell/sidebar";

/** Both export entry points use the same archive, including the referenced images. */
export async function downloadMarkdown(scope: "all" | "draft" | "published", selected: string[] = []) {
  const params = new URLSearchParams({ scope });
  for (const item of selected) params.append("id", item);
  const response = await fetch(`/api/admin/transfer?${params}`, { cache: "no-store" });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    const guidance = response.status === 413 ? " 请在文章列表的“导入与导出”中分批选择。" : "";
    throw new Error((data?.error?.message ?? "导出失败。") + guidance);
  }
  if (response.headers.get("X-Export-Articles") === "0") throw new Error("没有可导出的文章。");
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url; link.download = `limpid-${scope}.tar.gz`;
  link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Import and batch export, from the article list's ⋯ menu. The dialog only hides when closed:
 *  chosen files and a checked import plan survive closing and reopening. */
export function ContentTransfer({ articles, open, onOpenChange }: { articles: ArticleListItem[]; open: boolean; onOpenChange: (open: boolean) => void }) {
  const client = useQueryClient();
  const [selected, setSelected] = useState<string[]>([]);
  const download = useMutation({ mutationFn: (scope: "all" | "draft" | "published") => downloadMarkdown(scope, selected) });
  const [files, setFiles] = useState<File[]>([]), [plan, setPlan] = useState<ImportSummary | null>(null), [result, setResult] = useState<ImportResult | null>(null), [error, setError] = useState("");
  const prepare = useMutation({ mutationFn: async () => { const form = new FormData(); for (const file of files) form.append("files", file); const response = await fetch("/api/admin/transfer", { method: "POST", body: form }); const body = await response.json(); if (!response.ok) throw new Error(body.error?.message ?? "读取导入文件失败。"); return body as ImportSummary; } });
  const commit = useMutation({ mutationFn: () => apiRequest<ImportResult>("/api/admin/transfer", { method: "POST", body: JSON.stringify({ id: plan!.id, digest: plan!.digest, confirmDraftOnly: true }) }) });
  return <Dialog.Root open={open} onOpenChange={onOpenChange}>
    <Dialog.Portal>
      <Dialog.Overlay className="dialog-overlay" />
      <Dialog.Content className="lk-dialog content-transfer" aria-describedby={undefined}>
        <div className="lk-dialog-head"><Dialog.Title>导入与导出</Dialog.Title><Dialog.Close asChild><button type="button" className="lk-icon-button" aria-label="关闭">×</button></Dialog.Close></div>
        <div className="lk-dialog-body">
          <section aria-label="导出">
            <h3>导出</h3>
            <div className="transfer-actions">{(["published", "draft", "all"] as const).map((scope, index) => <button key={scope} className="btn btn-secondary btn-sm" disabled={download.isPending} onClick={() => { setError(""); void download.mutateAsync(scope).catch(failure => setError(failure.message)); }}>{["导出公开文章＋配图", "导出当前草稿＋配图", "导出草稿与公开快照"][index]}</button>)}</div>
            <p className="muted">tar.gz：Markdown、原图和校验清单，不含账号和配置。单批最多 100 篇、128 MiB。</p>
            <details className="disclosure"><summary>只导出选中的文章（{selected.length || "未选择时导出全部"}）</summary><div className="export-selection">{articles.map(item => <label key={item.id}><input type="checkbox" checked={selected.includes(item.id)} disabled={!selected.includes(item.id) && selected.length >= 100} onChange={() => setSelected(value => value.includes(item.id) ? value.filter(entry => entry !== item.id) : [...value, item.id])} />{item.title || "未命名草稿"}</label>)}</div></details>
          </section>
          <section aria-label="导入">
            <h3>导入</h3>
            <ol className="step-list">
              <li><b>选择文件</b>：Markdown 和它用到的配图，或之前导出的 tar.gz</li>
              <li><b>检查</b>：列出将要导入的文章；地址重名的自动加后缀</li>
              <li><b>确认</b>：只导入为草稿，不覆盖现有文章，也不会发布</li>
            </ol>
            <div className="file-field"><label className="btn btn-secondary btn-sm file-button">选择文件<input type="file" multiple accept=".md,.tar.gz,image/jpeg,image/png,image/webp" aria-label="导入 Markdown 与配图或 tar.gz 文件" onChange={event => { setFiles(Array.from(event.target.files ?? [])); setPlan(null); setResult(null); setError(""); }} /></label><span>{files.length ? files.map(file => file.name).join("、") : "未选择文件"}</span></div>
            {files.length > 0 && <button className="btn btn-secondary btn-sm" disabled={prepare.isPending || commit.isPending} onClick={() => { setError(""); void prepare.mutateAsync().then(setPlan).catch(failure => setError(failure.message)); }}>{prepare.isPending ? "检查中…" : "检查导入内容"}</button>}
            {plan && <div className="import-plan"><p>{plan.articles.length} 篇文章、{plan.media} 张配图；将新增 {plan.taxonomy} 个分类/标签。同名地址新增后缀，不覆盖现有文章。</p><ul>{plan.articles.map((item, index) => <li key={index}>{item.title || "无标题"} · <span className="mono">{item.slug}</span>{item.renamed ? "（同名已避让）" : ""}</li>)}</ul>{plan.warnings.map(text => <p key={text} className="muted">{text}</p>)}<button className="btn btn-primary btn-sm" disabled={commit.isPending || !!result} onClick={() => { setError(""); void commit.mutateAsync().then(value => { setResult(value); void client.invalidateQueries({ queryKey: ["admin-posts"] }); void client.invalidateQueries({ queryKey: overviewKey }); }).catch(failure => setError(`${failure.message} 暂存文件仍保留，可修正问题后重试确认；不会自动发布。`)); }}>确认仅导入为草稿</button></div>}
            {result && <p className="transfer-result" role="status">已导入 {result.articleIds.length} 篇新草稿。{result.articleIds[0] && <Link href={`/admin/posts/${result.articleIds[0]}`} onClick={() => onOpenChange(false)}>打开首篇检查</Link>} · 未自动发布。</p>}
            <details className="disclosure"><summary>frontmatter 格式</summary><pre>{'---\ntitle: "文章标题"\nslug: "stable-address"\ncategory: "design"\ntags: ["web", "markdown"]\npinned: false\npublishedAt: null\n---\n\n正文'}</pre><p className="muted">仅支持上述单行属性。图片路径须有随包配图；不解析可执行 YAML、MDX 或任意 HTML。导入暂存与失败文件不自动清理。</p></details>
          </section>
          {error && <p className="error transfer-error" role="alert">{error}</p>}
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
