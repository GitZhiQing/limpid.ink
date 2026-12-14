"use client";

import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { settingsSchema, type SettingsData, type SettingsValues } from "@/lib/management";
import { apiRequest } from "@/lib/api-client";
import { useUnsaved } from "@/lib/use-unsaved";
import { Card, FormRow, PageHeading } from "./admin-page";

/* The 站点 page of /admin/settings: the site's name and description, the home page counts and the about
   page, one under another (#home, #about). They are one settings record, edited in one form and saved
   whole from the bar at the bottom. */

type Field = "title" | "subtitle" | "description" | "homePinnedCount" | "homeRecentCount" | "aboutMarkdown";
const length = (text: string) => [...text].length;

export function SettingsWorkspace({ initial }: { initial: SettingsData }) {
  const [version, setVersion] = useState(initial.version);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const form = useForm<SettingsValues>({ resolver: zodResolver(settingsSchema), defaultValues: initial.values });
  const description = useWatch({ control: form.control, name: "description" }) ?? "";
  const dirty = form.formState.isDirty;
  useUnsaved(dirty);
  const save = useMutation({ mutationFn: (input: SettingsValues) => apiRequest<SettingsData>("/api/admin/settings", { method: "PUT", body: JSON.stringify({ values: input, expectedVersion: version }) }) });
  const submit = form.handleSubmit(async input => {
    setError(""); setSaved(false);
    try { const result = await save.mutateAsync(input); setVersion(result.version); form.reset(result.values); setSaved(true); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "设置未保存。"); }
  });
  async function reload() {
    if (dirty && !window.confirm("重新加载会替换本地未保存设置，确定继续？")) return;
    setError("");
    try { const result = await apiRequest<SettingsData>("/api/admin/settings"); setVersion(result.version); form.reset(result.values); setSaved(false); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "加载失败。"); }
  }
  const field = (name: Field) => ({ ...form.register(name, name === "homePinnedCount" || name === "homeRecentCount" ? { valueAsNumber: true } : undefined), id: `settings-${name}`, disabled: save.isPending, "aria-invalid": !!form.formState.errors[name] || undefined });
  const errors = form.formState.errors;

  return <form className="settings-form" onSubmit={submit} noValidate>
    <PageHeading title="站点" summary="站名、首页和关于页，改完一起保存" />
    <Card title="基本信息">
      <FormRow label="站名" htmlFor="settings-title" where={["每页左上角", "浏览器标签", "RSS 频道名"]}>
        <input className="field-name" {...field("title")} maxLength={40} />
        {errors.title && <span className="form-error">{errors.title.message}</span>}
      </FormRow>
      <FormRow label="副标题" htmlFor="settings-subtitle" description="跟在站名后面的一句话。手机上隐藏，读屏软件仍会读出。" where={["站名右侧", "首页的浏览器标签"]}>
        <input className="field-name" {...field("subtitle")} maxLength={60} />
      </FormRow>
      <FormRow label="站点描述" htmlFor="settings-description" description="页面上看不到，用于搜索结果和 RSS。" where={["搜索结果摘要", "RSS 频道说明"]}>
        <textarea className="field-wide" rows={3} {...field("description")} maxLength={200} />
        {errors.description ? <span className="form-error">{errors.description.message}</span> : length(description) > 80 && <p className="form-hint">搜索结果通常只显示前 80 字左右</p>}
      </FormRow>
    </Card>
    <Card title="首页" id="home">
      <FormRow label="置顶数量" htmlFor="settings-homePinnedCount" description="首页最前面最多放几篇置顶文章。在文章的属性行里勾“首页置顶”。填 0 不显示置顶。">
        <input className="w-num" type="number" min={0} max={10} {...field("homePinnedCount")} /> <span className="form-range">0–10</span>
        {errors.homePinnedCount && <span className="form-error">{errors.homePinnedCount.message}</span>}
      </FormRow>
      <FormRow label="最近更新数量" htmlFor="settings-homeRecentCount" description="置顶之后，按公开内容的更新时间再列几篇。只改草稿不算更新。其余文章在归档里。">
        <input className="w-num" type="number" min={1} max={30} {...field("homeRecentCount")} /> <span className="form-range">1–30</span>
        {errors.homeRecentCount && <span className="form-error">{errors.homeRecentCount.message}</span>}
      </FormRow>
    </Card>
    <Card title="关于页" id="about" aside={<a href="/about" target="_blank" rel="noopener">查看关于页<span aria-hidden="true"> ↗</span></a>}>
      <FormRow label="正文" htmlFor="settings-aboutMarkdown" description="用 Markdown 写，排版和文章正文相同。">
        <textarea className="field-wide settings-markdown" rows={14} {...field("aboutMarkdown")} />
        {errors.aboutMarkdown && <span className="form-error">{errors.aboutMarkdown.message}</span>}
      </FormRow>
    </Card>
    {error && <div className="management-error" role="alert"><p>{error}</p><button type="button" className="text-button" onClick={reload}>重新加载</button></div>}
    <div className="save-bar" data-dirty={dirty || undefined}>
      <span className="management-save-status" role="status">{save.isPending ? "保存中…" : dirty ? "有未保存的修改" : saved ? "已保存" : ""}</span>
      <span className="grow" />
      {dirty && <button type="button" className="text-button" onClick={() => { form.reset(); setSaved(false); }} disabled={save.isPending}>撤销修改</button>}
      <button className="btn btn-primary btn-sm" type="submit" disabled={save.isPending || !dirty}>保存</button>
    </div>
  </form>;
}
