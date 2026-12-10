"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { settingsSchema, type SettingsData, type SettingsValues } from "@/lib/management";
import { apiRequest } from "@/lib/api-client";
import { useUnsaved } from "@/lib/use-unsaved";
import { Prose } from "@/components/public/prose";

export function SettingsWorkspace({ initial }: { initial: SettingsData }) {
  const [version, setVersion] = useState(initial.version);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const form = useForm<SettingsValues>({ resolver: zodResolver(settingsSchema), defaultValues: initial.values });
  useUnsaved(form.formState.isDirty);
  const save = useMutation({ mutationFn: (values: SettingsValues) => apiRequest<SettingsData>("/api/admin/settings", { method: "PUT", body: JSON.stringify({ values, expectedVersion: version }) }) });
  const render = useMutation({ mutationFn: (markdown: string) => apiRequest<{ html: string }>("/api/admin/preview", { method: "POST", body: JSON.stringify({ markdown }) }) });
  const submit = form.handleSubmit(async values => {
    setError(""); setSaved(false);
    try { const result = await save.mutateAsync(values); setVersion(result.version); form.reset(result.values); setSaved(true); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "设置未保存。"); }
  });
  async function reload() {
    if (form.formState.isDirty && !window.confirm("重新加载会替换本地未保存设置，确定继续？")) return;
    setError("");
    try { const result = await apiRequest<SettingsData>("/api/admin/settings"); setVersion(result.version); form.reset(result.values); setSaved(false); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "加载失败。"); }
  }
  const errors = form.formState.errors;
  return <section className="management-workspace"><div className="admin-page-heading"><div><h1>站点设置</h1><p className="admin-page-description">品牌、关于与首页</p></div></div>
    <form className="settings-form" onSubmit={submit} noValidate>
      <section className="settings-section"><h2>站点信息</h2><div className="settings-fields"><label className="form-field">站名<input {...form.register("title")} disabled={save.isPending} />{errors.title && <span className="form-error">{errors.title.message}</span>}</label><label className="form-field">副标题<input {...form.register("subtitle")} disabled={save.isPending} /></label><label className="form-field settings-full-field">站点描述<textarea rows={3} {...form.register("description")} disabled={save.isPending} />{errors.description && <span className="form-error">{errors.description.message}</span>}</label></div></section>
      <section className="settings-section"><div className="management-section-heading"><h2>关于页面</h2><button type="button" className="text-button quiet" disabled={render.isPending} onClick={async () => { setError(""); try { setPreview((await render.mutateAsync(form.getValues("aboutMarkdown"))).html); } catch (failure) { setError(failure instanceof Error ? failure.message : "预览失败。"); } }}>{render.isPending ? "更新中…" : "预览关于"}</button></div><label className="form-field"><span className="sr-only">关于 Markdown</span><textarea rows={9} className="settings-markdown" aria-label="关于 Markdown" {...form.register("aboutMarkdown")} disabled={save.isPending} /></label>{errors.aboutMarkdown && <span className="form-error">{errors.aboutMarkdown.message}</span>}{preview !== null && <div className="settings-about-preview"><Prose html={preview} /></div>}</section>
      <section className="settings-section"><h2>首页条目</h2><div className="settings-fields"><label className="form-field">置顶数量<input className="w-num" type="number" min={0} max={10} {...form.register("homePinnedCount", { valueAsNumber: true })} disabled={save.isPending} />{errors.homePinnedCount && <span className="form-error">{errors.homePinnedCount.message}</span>}</label><label className="form-field">最近更新数量<input className="w-num" type="number" min={1} max={30} {...form.register("homeRecentCount", { valueAsNumber: true })} disabled={save.isPending} />{errors.homeRecentCount && <span className="form-error">{errors.homeRecentCount.message}</span>}</label></div></section>
      {error && <div className="management-error" role="alert"><p>{error}</p><button type="button" className="text-button" onClick={reload}>重新加载</button></div>}
      <div className="settings-actions"><button className="btn btn-primary" type="submit" disabled={save.isPending}>保存设置</button><span className="management-save-status" role="status">{save.isPending ? "保存中…" : form.formState.isDirty ? "未保存" : saved ? "已保存" : ""}</span><span>保存后立即生效于公开站点</span></div>
    </form>
  </section>;
}
