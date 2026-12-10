"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api-client";
import type { TaxonomyItem } from "@/lib/content";

export function TaxonomyCreate({ added }: { added: (kind: "category" | "tag", item: TaxonomyItem) => void }) {
  const [kind, setKind] = useState<"category" | "tag">("category");
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [error, setError] = useState("");
  const create = useMutation({ mutationFn: () => apiRequest<TaxonomyItem>("/api/admin/taxonomy", { method: "POST", body: JSON.stringify({ kind, name, slug }) }) });
  async function submit() {
    setError("");
    try { const item = await create.mutateAsync(); added(kind, item); setName(""); setSlug(""); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "创建失败。"); }
  }
  return <details className="taxonomy-create disclosure"><summary>新增分类 / 标签</summary><div>
    <label className="form-field">类型<select value={kind} onChange={event => setKind(event.target.value as "category" | "tag")}><option value="category">分类</option><option value="tag">标签</option></select></label>
    <label className="form-field">名称<input value={name} onChange={event => setName(event.target.value)} maxLength={40} placeholder="如：设计" /></label>
    <label className="form-field">网址名（英文）<input className="mono" value={slug} onChange={event => setSlug(event.target.value)} autoCapitalize="none" spellCheck={false} placeholder="如：design" /></label>
    <button className="btn btn-secondary btn-sm" type="button" onClick={submit} disabled={create.isPending || !name.trim() || !slug.trim()}>{create.isPending ? "正在创建…" : "创建并选中"}</button>
    {error && <p className="error" role="alert">{error}</p>}
  </div></details>;
}
