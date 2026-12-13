"use client";

import { useEffect, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { settingsSchema, type SettingsData, type SettingsValues } from "@/lib/management";
import { homeSelection, type HomeCandidate } from "@/lib/content";
import { apiRequest } from "@/lib/api-client";
import { useUnsaved } from "@/lib/use-unsaved";
import { Prose } from "@/components/public/prose";
import { Card, FormRow, PageHeading } from "./admin-page";

/* Site settings, in three sections of /admin/settings: 站点 (name, subtitle, description), 首页 (the
   counts), 关于 (the about page). Each section edits the same settings record and saves it whole;
   beside the fields it shows where they appear, live. Like every settings section, each opens with a
   heading and a line saying what it is for. */

const headings: Record<SiteSection, [string, string]> = {
  site: ["站点", "站名、副标题和给搜索引擎的描述"],
  home: ["首页", "首页列几篇文章，只列日期和标题"],
  about: ["关于", "关于页的内容，排版和文章正文相同"]
};

export type SiteSection = "site" | "home" | "about";
type Field = "title" | "subtitle" | "description" | "homePinnedCount" | "homeRecentCount" | "aboutMarkdown";
const dateLabel = (value: string) => new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value)).replaceAll("/", ".");
const length = (text: string) => [...text].length;

/** The home page for a pair of counts, in words: how many, pinned first, what does not fit. */
function homeSentence(candidates: HomeCandidate[], pinnedCount: number, recentCount: number) {
  const { pinned, recent, allPinned } = homeSelection(candidates, pinnedCount, recentCount);
  const parts = [`首页会列出 ${pinned.length + recent.length} 篇：`];
  parts.push(pinnedCount === 0 ? "不显示置顶，" : pinned.length ? `${pinned.length} 篇置顶在最前（现在共有 ${allPinned.length} 篇标了置顶），` : "置顶的位置留着，但现在没有文章标了置顶，");
  parts.push(`接着是最近更新的 ${recent.length} 篇`);
  if (recent.length < recentCount) parts.push(pinned.length ? `（想放 ${recentCount} 篇，但除了置顶只剩 ${recent.length} 篇公开文章）` : `（想放 ${recentCount} 篇，但现在只有 ${recent.length} 篇公开文章）`);
  parts.push("。");
  if (pinnedCount > 0 && allPinned.length > pinnedCount) parts.push(`有 ${allPinned.length - pinnedCount} 篇置顶文章排不进去，按更新时间回到“最近更新”里。`);
  parts.push(`其余的在归档里（共 ${candidates.length} 篇公开）。`);
  return parts.join("");
}

/** A small drawing of the public home page: the header, then pinned and recent titles. */
function MiniHome({ values, candidates, focus }: { values: SettingsValues; candidates: HomeCandidate[]; focus: Field | null }) {
  const { pinned, recent } = homeSelection(candidates, values.homePinnedCount, values.homeRecentCount);
  const mark = (field: Field | Field[]) => (Array.isArray(field) ? field : [field]).includes(focus as Field) ? "" : undefined;
  return <div className="mini-home" aria-label="首页缩略图">
    <div className="mini-home-head"><span className="mini-home-brand" data-highlight={mark("title")}>{values.title || "（未填站名）"}</span><span className="mini-home-subtitle" data-highlight={mark("subtitle")}>{values.subtitle}</span><span className="mini-home-nav">首页 归档 小记 关于</span></div>
    <ol className="mini-home-list">
      <div data-highlight={mark("homePinnedCount")}>{pinned.map(item => <li key={item.id}><time>{dateLabel(item.updatedAt)}</time><span><span className="mini-home-pin">[置顶]</span> {item.title || "无标题"}</span></li>)}</div>
      <div data-highlight={mark("homeRecentCount")}>{recent.map(item => <li key={item.id}><time>{dateLabel(item.updatedAt)}</time><span>{item.title || "无标题"}</span></li>)}</div>
      {!pinned.length && !recent.length && <li className="mini-home-empty">暂无公开文章。</li>}
    </ol>
  </div>;
}

export function SettingsWorkspace({ section, initial, candidates }: { section: SiteSection; initial: SettingsData; candidates: HomeCandidate[] }) {
  const [version, setVersion] = useState(initial.version);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [focus, setFocus] = useState<Field | null>(null);
  const [aboutHtml, setAboutHtml] = useState<string | null>(null);
  const form = useForm<SettingsValues>({ resolver: zodResolver(settingsSchema), defaultValues: initial.values });
  const values = useWatch({ control: form.control }) as SettingsValues;
  const dirty = form.formState.isDirty;
  useUnsaved(dirty);
  const save = useMutation({ mutationFn: (input: SettingsValues) => apiRequest<SettingsData>("/api/admin/settings", { method: "PUT", body: JSON.stringify({ values: input, expectedVersion: version }) }) });
  const render = useMutation({ mutationFn: (markdown: string) => apiRequest<{ html: string }>("/api/admin/preview", { method: "POST", body: JSON.stringify({ markdown }) }) });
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
  // The about page renders on the server, as on the public site; refresh it after typing pauses.
  const about = values.aboutMarkdown ?? "";
  useEffect(() => {
    if (section !== "about") return;
    const timer = window.setTimeout(() => { void render.mutateAsync(about).then(result => setAboutHtml(result.html)).catch(() => undefined); }, aboutHtml === null ? 0 : 500);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [about, section]);
  const field = (name: Field) => ({ ...form.register(name, name === "homePinnedCount" || name === "homeRecentCount" ? { valueAsNumber: true } : undefined), id: `settings-${name}`, disabled: save.isPending, onFocus: () => setFocus(name), onBlur: () => setFocus(null), "aria-invalid": !!form.formState.errors[name] || undefined });
  const errors = form.formState.errors;
  const pinnedCount = Number.isFinite(values.homePinnedCount) ? values.homePinnedCount : 0;
  const recentCount = Number.isFinite(values.homeRecentCount) ? values.homeRecentCount : 1;
  const safeValues = { ...values, homePinnedCount: pinnedCount, homeRecentCount: recentCount };

  return <form className="settings-form" onSubmit={submit} noValidate>
    <PageHeading title={headings[section][0]} summary={headings[section][1]} />
    {section === "site" && <>
      <Card>
        <FormRow label="站名" htmlFor="settings-title" where={["每页左上角", "浏览器标签", "RSS 频道名"]}>
          <input className="field-name" {...field("title")} maxLength={40} />
          {errors.title && <span className="form-error">{errors.title.message}</span>}
        </FormRow>
        <FormRow label="副标题" htmlFor="settings-subtitle" description="跟在站名后面的一句话。手机上隐藏，读屏软件仍会读出。" where={["站名右侧", "首页的浏览器标签"]}>
          <input className="field-name" {...field("subtitle")} maxLength={60} />
        </FormRow>
        <FormRow label="站点描述" htmlFor="settings-description" description="页面上看不到，用于搜索结果和 RSS。" where={["搜索结果摘要", "RSS 频道说明"]}>
          <textarea className="field-wide" rows={3} {...field("description")} maxLength={200} />
          {errors.description ? <span className="form-error">{errors.description.message}</span> : length(values.description ?? "") > 80 && <p className="form-hint">搜索结果通常只显示前 80 字左右</p>}
        </FormRow>
      </Card>
      <Card title="在别处的样子" label="前台预览">
        <div className="settings-previews">
          <div className="preview-window"><div className="preview-tab" data-highlight={focus === "title" || focus === "subtitle" ? "" : undefined}>{values.title} · {values.subtitle}</div><MiniHome values={safeValues} candidates={candidates} focus={focus} /></div>
          <div className="settings-serp">
            <p className="preview-label">搜索结果</p>
            <div className="serp"><p className="serp-url">limpid.ink</p><p className="serp-title" data-highlight={focus === "title" || focus === "subtitle" ? "" : undefined}>{values.title} · {values.subtitle}</p><p className="serp-text" data-highlight={focus === "description" ? "" : undefined}>{values.description ? (length(values.description) > 80 ? `${[...values.description].slice(0, 80).join("")}…` : values.description) : <span className="muted">（没有描述时，搜索引擎会自己从页面里摘一段）</span>}</p></div>
            <p className="preview-label">RSS 阅读器</p>
            <div className="serp"><p className="serp-title rss" data-highlight={focus === "title" ? "" : undefined}>{values.title}</p><p className="serp-text" data-highlight={focus === "description" ? "" : undefined}>{values.description}</p></div>
          </div>
        </div>
      </Card>
    </>}
    {section === "home" && <Card>
      <FormRow label="置顶数量" htmlFor="settings-homePinnedCount" description="首页最前面最多放几篇置顶文章。在文章的属性行里勾“首页置顶”。填 0 不显示置顶。">
        <input className="w-num" type="number" min={0} max={10} {...field("homePinnedCount")} /> <span className="form-range">0–10</span>
        {errors.homePinnedCount && <span className="form-error">{errors.homePinnedCount.message}</span>}
      </FormRow>
      <FormRow label="最近更新数量" htmlFor="settings-homeRecentCount" description="置顶之后，按公开内容的更新时间再列几篇。只改草稿不算更新。">
        <input className="w-num" type="number" min={1} max={30} {...field("homeRecentCount")} /> <span className="form-range">1–30</span>
        {errors.homeRecentCount && <span className="form-error">{errors.homeRecentCount.message}</span>}
      </FormRow>
      <FormRow label="按现在的文章，首页会是">
        <div className="home-result">
          <p className="home-sentence" role="status">{homeSentence(candidates, pinnedCount, recentCount)}</p>
          <MiniHome values={safeValues} candidates={candidates} focus={focus} />
        </div>
      </FormRow>
    </Card>}
    {section === "about" && <Card>
      <div className="settings-about">
        <label className="sr-only" htmlFor="settings-aboutMarkdown">关于 Markdown</label>
        <textarea className="settings-markdown" rows={16} aria-label="关于 Markdown" {...field("aboutMarkdown")} />
        <div className="settings-about-preview" aria-label="关于页预览">{aboutHtml === null ? <p className="muted" role="status">正在生成预览…</p> : <Prose html={aboutHtml} />}</div>
      </div>
      {errors.aboutMarkdown && <span className="form-error">{errors.aboutMarkdown.message}</span>}
    </Card>}
    {error && <div className="management-error" role="alert"><p>{error}</p><button type="button" className="text-button" onClick={reload}>重新加载</button></div>}
    <div className="save-bar" data-dirty={dirty || undefined}>
      <span className="management-save-status" role="status">{save.isPending ? "保存中…" : dirty ? "有未保存的修改" : saved ? "已保存" : ""}</span>
      <span className="grow" />
      {dirty && <button type="button" className="text-button" onClick={() => { form.reset(); setSaved(false); }} disabled={save.isPending}>撤销修改</button>}
      <button className="btn btn-primary btn-sm" type="submit" disabled={save.isPending || !dirty}>保存</button>
    </div>
  </form>;
}
