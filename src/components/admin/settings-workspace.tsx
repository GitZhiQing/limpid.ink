"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { settingsSchema, type SettingsData, type SettingsValues } from "@/lib/management";
import type { HomeOrder, HomePinned as Pinned } from "@/lib/home";
import { apiRequest } from "@/lib/api-client";
import { useUnsaved } from "@/lib/use-unsaved";
import { canLeaveEditor } from "@/lib/editor-navigation";
import { Card, FilterChips, FormField, PageHeading } from "./admin-page";
import { HomePinned } from "./home-pinned";
import { LineBreakOptions } from "./line-break-options";
import { DataManagement } from "./data-management";

/** Site details, writing preferences and home order share one form. */

const homeOrders: { value: HomeOrder; label: string }[] = [{ value: "updated", label: "更新时间" }, { value: "published", label: "发布时间" }];

type Field = "title" | "subtitle" | "description" | "homeRecentCount";
const length = (text: string) => [...text].length;

export function SettingsWorkspace({ initial, pinned }: { initial: SettingsData; pinned: Pinned[] }) {
  const queryClient = useQueryClient();
  const [version, setVersion] = useState(initial.version);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const form = useForm<SettingsValues>({ resolver: zodResolver(settingsSchema), defaultValues: initial.values });
  const description = useWatch({ control: form.control, name: "description" }) ?? "";
  const [homeOrder, pinnedOrder, pinnedIds, lineBreaks] = useWatch({ control: form.control, name: ["homeOrder", "homePinnedOrder", "homePinnedIds", "lineBreaks"] });
  // The choices that are not text fields live in the form's values (from defaultValues), so saving sends
  // them and a reset puts them back; picking one marks the form changed.
  const choose = <K extends "homeOrder" | "homePinnedOrder" | "homePinnedIds" | "lineBreaks">(name: K, value: SettingsValues[K]) => form.setValue(name, value as never, { shouldDirty: true });
  const dirty = form.formState.isDirty;
  useUnsaved(dirty);
  // Fragments are not sent to the server. Honour old bookmarks without discarding edits.
  const router = useRouter();
  useEffect(() => {
    const follow = async () => {
      if (location.hash !== "#about") return;
      if (await canLeaveEditor()) router.replace("/admin/posts/about");
      else window.history.replaceState(null, "", location.pathname + location.search);
    };
    void follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, [router]);
  const save = useMutation({ mutationFn: ({ aboutMarkdown: _, ...values }: SettingsValues) => apiRequest<SettingsData>("/api/admin/settings", { method: "PUT", body: JSON.stringify({ values, expectedVersion: version }) }) });
  const submit = form.handleSubmit(async input => {
    setError(""); setSaved(false);
    try {
      const result = await save.mutateAsync(input);
      queryClient.setQueryData(["site-settings"], result);
      setVersion(result.version); form.reset(result.values); setSaved(true);
    }
    catch (failure) { setError(failure instanceof Error ? failure.message : "设置未保存。"); }
  });
  async function reload() {
    if (dirty && !window.confirm("重新加载会替换本地未保存设置，确定继续？")) return;
    setError("");
    try { const result = await apiRequest<SettingsData>("/api/admin/settings"); setVersion(result.version); form.reset(result.values); setSaved(false); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "加载失败。"); }
  }
  const errors = form.formState.errors;
  // Each control is described by its help line, and by its error while there is one.
  const field = (name: Field) => {
    const id = `settings-${name}`;
    return { ...form.register(name, name === "homeRecentCount" ? { valueAsNumber: true } : undefined), id, disabled: save.isPending, "aria-invalid": !!errors[name] || undefined, "aria-describedby": `${id}-help${errors[name] ? ` ${id}-error` : ""}` };
  };
  const characters = length(description);

  return <form className="settings-form" onSubmit={submit} noValidate>
    <PageHeading title="设置" />
    <Card title="基本信息">
      <div className="settings-fields">
        <FormField label="站名" htmlFor="settings-title" help="显示在每页左上角、浏览器标签和 RSS 频道名。" error={errors.title?.message}>
          <input {...field("title")} maxLength={40} />
        </FormField>
        <FormField label="副标题" htmlFor="settings-subtitle" help="跟在站名后面的一句话，也出现在首页的浏览器标签里。手机上隐藏，读屏软件仍会读出。" error={errors.subtitle?.message}>
          <input {...field("subtitle")} maxLength={60} />
        </FormField>
        <FormField label="站点描述" htmlFor="settings-description" error={errors.description?.message}
          help={`页面上看不到，用于搜索结果和 RSS。${characters > 80 ? `现在 ${characters} 字，搜索结果通常只显示前 80 字左右。` : ""}`}>
          <textarea rows={3} {...field("description")} maxLength={200} />
        </FormField>
        <div id="writing"><LineBreakOptions value={lineBreaks} onChange={value => choose("lineBreaks", value)} disabled={save.isPending} /></div>
        <label id="comments" className="lk-break-options">
          <span>全站评论<small id="comments-help">开启后，默认允许访客在已发布的文章下评论。可在文章编辑器的“更多操作”中单独关闭。关闭全站评论会收起评论区，保留已有评论和单篇设置。</small></span>
          <input type="checkbox" role="switch" className="lk-switch" aria-label="全站评论" aria-describedby="comments-help"
            {...form.register("commentsEnabled")} disabled={save.isPending} />
        </label>
        <label id="views" className="lk-break-options">
          <span>网站访问统计<small id="views-help">只统计公开页面的浏览次数，不识别读者，不计入已登录的博主。关闭后保留历史数据。</small></span>
          <input type="checkbox" role="switch" className="lk-switch" aria-label="网站访问统计" aria-describedby="views-help"
            {...form.register("pageViews")} disabled={save.isPending} />
        </label>
      </div>
    </Card>
    <Card title="首页" id="home">
      <div className="settings-fields">
        {/* How the rest are ordered and how many, read as one line: "按 [更新时间|发布时间] 列 [5] 篇". */}
        <div className="settings-field" role="group" aria-labelledby="settings-rest-label" aria-describedby="settings-homeRecentCount-help">
          <span className="settings-label" id="settings-rest-label">其余文章</span>
          <div className="settings-inline">
            <span aria-hidden="true">按</span>
            <FilterChips<HomeOrder> label="文章排序" value={homeOrder ?? "updated"} options={homeOrders} onChange={value => { if (!save.isPending) choose("homeOrder", value); }} />
            <span aria-hidden="true">从新到旧，列</span>
            <label className="sr-only" htmlFor="settings-homeRecentCount">文章数量</label>
            <input className="w-num" type="number" min={1} max={30} {...field("homeRecentCount")} />
            <span aria-hidden="true">篇</span>
          </div>
          <p className="settings-help" id="settings-homeRecentCount-help">排在置顶文章之后，可列 1–30 篇，首页显示所选的日期。</p>
          {errors.homeRecentCount && <p className="form-error" id="settings-homeRecentCount-error">{errors.homeRecentCount.message}</p>}
        </div>
        <div className="settings-field" role="group" aria-labelledby="settings-pinned-label">
          <span className="settings-label" id="settings-pinned-label">置顶文章</span>
          <HomePinned items={pinned} order={pinnedOrder ?? "updated"} ids={pinnedIds ?? []} rest={homeOrder ?? "updated"} disabled={save.isPending}
            onOrder={value => choose("homePinnedOrder", value)} onIds={value => choose("homePinnedIds", value)} />
        </div>
      </div>
    </Card>
    <DataManagement unsaved={dirty || save.isPending} />
    {error && <div className="management-error" role="alert"><p>{error}</p><button type="button" className="text-button" onClick={reload}>重新加载</button></div>}
    <div className="save-bar" data-dirty={dirty || undefined}>
      <span className="management-save-status" role="status">{save.isPending ? "保存中…" : dirty ? "有未保存的修改" : saved ? "已保存" : ""}</span>
      <span className="grow" />
      {dirty && <button type="button" className="text-button" onClick={() => { form.reset(); setSaved(false); }} disabled={save.isPending}>撤销修改</button>}
      <button className="btn btn-primary btn-sm" type="submit" disabled={save.isPending || !dirty}>保存</button>
    </div>
  </form>;
}
