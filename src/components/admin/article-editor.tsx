"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import * as Dialog from "@radix-ui/react-dialog";
import { z } from "zod";
import { ApiError, apiRequest } from "@/lib/api-client";
import { draftSchema, draftSignature, draftValues, type ArticleData, type DraftInput, type RevisionSummary, type Taxonomy, type TaxonomyItem } from "@/lib/content";
import type { EditorLeaveDetail } from "@/lib/editor-navigation";
import { MarkdownPreview } from "./markdown-preview";
import { RevisionHistory } from "./revision-history";
import { ArticleMerge } from "./article-merge";
import { TaxonomyCreate } from "./taxonomy-create";
import { statusLabels } from "@/lib/admin-format";
import { overviewKey } from "./shell/sidebar";

const MarkdownEditor = dynamic(() => import("./markdown-editor"), { ssr: false, loading: () => <p className="muted editor-loading">正在加载 Markdown 编辑器…</p> });
type SaveState = "saved" | "dirty" | "saving" | "error" | "conflict";
type PendingAction = { kind: "publish" | "unpublish" | "recycle"; article: ArticleData };
const recoverySchema = z.object({ version: z.number().int().positive(), baseRevisionId: z.uuid().optional(), draft: draftSchema.extend({ slug: z.string().max(100) }) });

function complete(value: z.input<typeof draftSchema>): DraftInput {
  return { title: value.title ?? "", slug: value.slug ?? "", markdown: value.markdown ?? "", categoryId: value.categoryId ?? null, tagIds: value.tagIds ?? [], pinned: value.pinned ?? false, publishedAt: value.publishedAt ?? null };
}
function localDate(value: string | null) {
  if (!value) return "";
  const parts = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(value));
  return parts.replace(" ", "T");
}

export function ArticleEditor({ initial, initialTaxonomy }: { initial: ArticleData; initialTaxonomy: Taxonomy }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const form = useForm<z.input<typeof draftSchema>, unknown, DraftInput>({ resolver: zodResolver(draftSchema), defaultValues: draftValues(initial.draft) });
  const watched = useWatch({ control: form.control });
  const draft = complete(watched as z.input<typeof draftSchema>);
  const signature = draftSignature(draft);
  const [article, setArticle] = useState(initial);
  const [taxonomy, setTaxonomy] = useState(initialTaxonomy);
  const [mode, setMode] = useState<"edit" | "split" | "preview">("split");
  const [properties, setProperties] = useState(true);
  const [compact, setCompact] = useState(false);
  const [focused, setFocused] = useState(false);
  const [history, setHistory] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const mergeBase = useRef<string | null>(initial.draft.id);
  const propertiesTrigger = useRef<HTMLButtonElement | null>(null);
  const moreMenu = useRef<HTMLDetailsElement | null>(null);
  const [composing, setComposing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [error, setError] = useState("");
  const [savedSignature, setSavedSignature] = useState(draftSignature(draftValues(initial.draft)));
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [recovery, setRecovery] = useState<z.infer<typeof recoverySchema> | null>(null);
  const version = useRef(initial.version);
  const serverArticle = useRef(initial);
  const lastSaved = useRef(savedSignature);
  const stateRef = useRef<SaveState>("saved");
  const compositionRef = useRef(false);
  const flight = useRef<Promise<ArticleData | null> | null>(null);
  const flushRef = useRef<(chase?: boolean) => Promise<ArticleData | null>>(async () => null);
  // Autosave bookkeeping: when the current unsaved run began, and how many automatic retries have failed.
  const dirtySince = useRef<number | null>(null);
  const retries = useRef(0);
  const [autoRetry, setAutoRetry] = useState(false);
  // Pasted or dropped images still uploading. They join the draft only once stored, so publishing waits.
  const [uploads, setUploads] = useState(0);
  const uploadsRef = useRef(0);
  uploadsRef.current = uploads;
  const actionTrigger = useRef<HTMLElement | null>(null);
  const recoveryKey = `limpid:unsubmitted:${initial.id}`;
  const hasUnsaved = signature !== savedSignature;

  useEffect(() => {
    // The editor shares the window with the sidebar and the list (532px): the properties panel fits
    // beside the writing area only on wide windows; elsewhere it opens as a sheet.
    const narrow = window.matchMedia("(max-width: 1599px)");
    const single = window.matchMedia("(max-width: 900px)");
    const sync = () => {
      if (narrow.matches) setProperties(false);
      setCompact(narrow.matches);
      if (single.matches) setMode(current => current === "split" ? "edit" : current);
    };
    if (narrow.matches) setProperties(false);
    sync(); narrow.addEventListener("change", sync); single.addEventListener("change", sync);
    return () => { narrow.removeEventListener("change", sync); single.removeEventListener("change", sync); };
  }, []);
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key === "\\") { event.preventDefault(); setFocused(value => !value); return; }
      if (focused && event.key === "Escape" && !event.defaultPrevented) setFocused(false);
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, [focused]);

  const save = useMutation({ mutationFn: (body: { expectedVersion: number; draft: DraftInput }) => apiRequest<ArticleData>(`/api/admin/posts/${initial.id}/draft`, { method: "PUT", body: JSON.stringify(body) }) });
  const publish = useMutation({ mutationFn: (body: { expectedVersion: number; revisionId: string }) => apiRequest<ArticleData>(`/api/admin/posts/${initial.id}/publish`, { method: "POST", body: JSON.stringify(body) }) });
  const unpublish = useMutation({ mutationFn: (expectedVersion: number) => apiRequest<ArticleData>(`/api/admin/posts/${initial.id}/unpublish`, { method: "POST", body: JSON.stringify({ expectedVersion }) }) });
  const recycle = useMutation({ mutationFn: (expectedVersion: number) => apiRequest<ArticleData>(`/api/admin/posts/${initial.id}/recycle`, { method: "POST", body: JSON.stringify({ expectedVersion }) }) });
  const restore = useMutation({ mutationFn: (body: { expectedVersion: number; revisionId: string }) => apiRequest<ArticleData>(`/api/admin/posts/${initial.id}/restore`, { method: "POST", body: JSON.stringify(body) }) });

  function status(value: SaveState) { stateRef.current = value; setSaveState(value); }
  function adopt(result: ArticleData, reset = false) {
    serverArticle.current = result; version.current = result.version; mergeBase.current = result.draft.id; setArticle(result);
    if (reset) {
      const values = draftValues(result.draft); form.reset(values);
      lastSaved.current = draftSignature(values); setSavedSignature(lastSaved.current); status("saved");
      setRecovery(null); try { sessionStorage.removeItem(recoveryKey); } catch { /* optional insurance only */ }
    }
  }

  // `chase` is for explicit saves (leaving, publishing, Ctrl/⌘ S): keep saving until the stored draft
  // matches the latest input. Autosave passes false and stores one snapshot per run, so typing during a
  // save does not produce a burst of revisions; the next pause saves the rest.
  async function flushSave(chase = true): Promise<ArticleData | null> {
    if (compositionRef.current || stateRef.current === "conflict") return null;
    if (flight.current) {
      const previous = await flight.current;
      return chase ? flushSave(true) : previous;
    }
    const job = (async () => {
      try {
        for (let attempt = 0; attempt < (chase ? 8 : 1); attempt++) {
          if (compositionRef.current) { status("dirty"); return null; }
          const parsed = draftSchema.safeParse(form.getValues());
          if (!parsed.success) {
            await form.trigger(); setAutoRetry(false); status("error"); setError(parsed.error.issues[0]?.message ?? "属性需要修正后才能保存。"); return null;
          }
          const snapshot = draftSignature(parsed.data);
          if (snapshot === lastSaved.current) { setAutoRetry(false); status("saved"); return serverArticle.current; }
          status("saving"); setError("");
          const result = await save.mutateAsync({ expectedVersion: version.current, draft: parsed.data });
          adopt(result);
          lastSaved.current = draftSignature(draftValues(result.draft)); setSavedSignature(lastSaved.current);
          retries.current = 0; dirtySince.current = null; setAutoRetry(false);
          if (draftSignature(complete(form.getValues())) === lastSaved.current) {
            status("saved");
            try { sessionStorage.removeItem(recoveryKey); } catch { /* a cache never counts as server persistence */ }
            await queryClient.invalidateQueries({ queryKey: ["revisions", initial.id] });
            void queryClient.invalidateQueries({ queryKey: ["admin-posts"] }); void queryClient.invalidateQueries({ queryKey: overviewKey });
            return result;
          }
        }
        status("dirty"); return null;
      } catch (failure) {
        // Only a stale version is a conflict to merge. Other 409s (an address already taken) are field
        // errors: they clear with the next edit. Lost connections and busy servers retry by themselves.
        const versionConflict = failure instanceof ApiError && failure.status === 409 && failure.details?.currentVersion !== undefined;
        setAutoRetry(failure instanceof ApiError && (failure.status === 0 || failure.status === 408 || failure.status === 429 || failure.status >= 500));
        status(versionConflict ? "conflict" : "error");
        setError(failure instanceof Error ? failure.message : "保存失败。当前编辑内容仍保留在编辑器中。");
        dirtySince.current = null; // the next edit starts a fresh autosave wait instead of saving on every keystroke
        return null;
      }
    })();
    flight.current = job;
    try { return await job; } finally { flight.current = null; }
  }
  flushRef.current = flushSave;

  // Autosave: shortly after typing pauses, and at least every 10 seconds while typing continues.
  useEffect(() => {
    if (!hasUnsaved) { dirtySince.current = null; return; }
    dirtySince.current ??= Date.now();
    if (composing || busy || saveState === "conflict") return;
    const wait = Math.max(0, Math.min(900, dirtySince.current + 10000 - Date.now()));
    const timer = window.setTimeout(() => void flushRef.current(false), wait);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, savedSignature, composing, busy, saveState === "conflict"]);
  // A save that failed for want of a connection retries on its own (2s, 4s, 8s … up to 30s) and as soon
  // as the browser reports it is back online. Field errors and conflicts wait for the writer instead.
  useEffect(() => {
    if (saveState !== "error" || !autoRetry || busy || composing) return;
    const retry = () => void flushRef.current(false);
    const timer = window.setTimeout(() => { retries.current += 1; retry(); }, Math.min(30000, 2000 * 2 ** retries.current));
    window.addEventListener("online", retry);
    return () => { window.clearTimeout(timer); window.removeEventListener("online", retry); };
  }, [saveState, autoRetry, busy, composing]);
  // Nothing needs saving by hand. Ctrl/⌘ S still saves at once, from any field on the page, and keeps
  // the browser's "save page as" dialog away.
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      if (!busy && !pending) void flushRef.current();
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [busy, pending]);

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(recoveryKey);
      if (!raw) return;
      const cached = recoverySchema.safeParse(JSON.parse(raw));
      if (cached.success && draftSignature(cached.data.draft) !== lastSaved.current) setRecovery(cached.data);
      else sessionStorage.removeItem(recoveryKey);
    } catch { /* local recovery is optional, SQLite remains authoritative */ }
  }, [recoveryKey]);
  useEffect(() => {
    if (!hasUnsaved) return;
    try { sessionStorage.setItem(recoveryKey, JSON.stringify({ version: version.current, baseRevisionId: mergeBase.current ?? undefined, draft })); } catch { /* never display Saved for this */ }
  }, [signature, hasUnsaved, recoveryKey, draft]);

  useEffect(() => {
    const dirty = () => !!flight.current || draftSignature(complete(form.getValues())) !== lastSaved.current;
    // Images still uploading are not in the draft yet; leaving would drop them, so ask first.
    const keepUploads = () => !uploadsRef.current || window.confirm("还有图片正在上传，离开后不会插入正文。确定离开？");
    const unload = (event: BeforeUnloadEvent) => { if (dirty() || uploadsRef.current) { event.preventDefault(); event.returnValue = ""; } };
    const leave = (event: Event) => {
      const detail = (event as CustomEvent<EditorLeaveDetail>).detail;
      if (!keepUploads()) { detail.waitUntil(Promise.resolve(false)); return; }
      if (dirty()) detail.waitUntil(flushRef.current().then(Boolean));
    };
    const links = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || (!dirty() && !uploadsRef.current)) return;
      const anchor = (event.target as Element).closest<HTMLAnchorElement>("a[href]");
      if (!anchor || anchor.target === "_blank" || anchor.hasAttribute("download")) return;
      const url = new URL(anchor.href);
      if (url.origin !== location.origin || (url.pathname === location.pathname && !url.search)) return;
      event.preventDefault(); event.stopPropagation();
      if (!keepUploads()) return;
      void flushRef.current().then(result => { if (result) router.push(url.pathname + url.search + url.hash); });
    };
    window.addEventListener("beforeunload", unload);
    window.addEventListener("limpid:leave-editor", leave);
    document.addEventListener("click", links, true);
    return () => { window.removeEventListener("beforeunload", unload); window.removeEventListener("limpid:leave-editor", leave); document.removeEventListener("click", links, true); };
  }, [form, router]);

  function composition(active: boolean) { compositionRef.current = active; setComposing(active); }
  async function prepare(kind: PendingAction["kind"], trigger: HTMLButtonElement) {
    actionTrigger.current = trigger.closest("details")?.querySelector("summary") ?? trigger;
    if (moreMenu.current) moreMenu.current.open = false;
    setBusy(true); setError("");
    try {
      const current = await flushRef.current();
      if (!current) { if (stateRef.current === "dirty") setError("仍有未保存输入，请结束输入后再试。"); return; }
      setPending({ kind, article: current });
    } finally { setBusy(false); }
  }
  async function confirmAction() {
    if (!pending) return;
    setBusy(true); setError("");
    try {
      const current = pending.article;
      if (pending.kind === "recycle") {
        await recycle.mutateAsync(current.version);
        await queryClient.invalidateQueries({ queryKey: ["admin-posts"] }); void queryClient.invalidateQueries({ queryKey: overviewKey }); void queryClient.invalidateQueries({ queryKey: ["trash"] });
        try { sessionStorage.removeItem(recoveryKey); } catch { /* optional */ }
        router.push("/admin/posts");
        return;
      }
      const result = pending.kind === "publish" ? await publish.mutateAsync({ expectedVersion: current.version, revisionId: current.draft.id }) : await unpublish.mutateAsync(current.version);
      adopt(result); setPending(null);
      await queryClient.invalidateQueries({ queryKey: ["admin-posts"] }); void queryClient.invalidateQueries({ queryKey: overviewKey });
      await queryClient.invalidateQueries({ queryKey: ["revisions", initial.id] });
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 409) status("conflict");
      setError(failure instanceof Error ? failure.message : "操作失败，未确认成功。"); setPending(null);
    } finally { setBusy(false); }
  }
  async function restoreVersion(item: RevisionSummary) {
    if (!window.confirm(`将第 ${item.number} 版恢复为新草稿。当前编辑会先保存，公开版保持不变。继续？`)) return;
    setBusy(true); setError("");
    try {
      const current = await flushRef.current(); if (!current) return;
      adopt(await restore.mutateAsync({ expectedVersion: current.version, revisionId: item.id }), true);
      await queryClient.invalidateQueries({ queryKey: ["revisions", initial.id] });
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 409) status("conflict");
      setError(failure instanceof Error ? failure.message : "恢复失败。");
    } finally { setBusy(false); }
  }
  async function reload() {
    if (hasUnsaved && !window.confirm("加载服务器版本将替换当前编辑内容。建议先导出本地副本；确认继续？")) return;
    setBusy(true); setError("");
    try { adopt(await apiRequest<ArticleData>(`/api/admin/posts/${initial.id}`), true); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "加载失败。"); }
    finally { setBusy(false); }
  }
  function exportDraft() {
    const value = complete(form.getValues());
    const metadata = ["---", `title: ${JSON.stringify(value.title)}`, `slug: ${JSON.stringify(value.slug)}`, `category: ${JSON.stringify(taxonomy.categories.find(item => item.id === value.categoryId)?.slug ?? null)}`, `tags: ${JSON.stringify(taxonomy.tags.filter(item => value.tagIds.includes(item.id)).map(item => item.slug))}`, `pinned: ${value.pinned}`, `publishedAt: ${JSON.stringify(value.publishedAt)}`, "---", "", value.markdown];
    const url = URL.createObjectURL(new Blob([metadata.join("\n")], { type: "text/markdown;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = `${value.slug.replace(/[^a-z0-9-]/g, "").slice(0, 80) || "article"}--local-draft.md`;
    link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function added(kind: "category" | "tag", item: TaxonomyItem) {
    setTaxonomy(value => ({ ...value, [kind === "category" ? "categories" : "tags"]: [...value[kind === "category" ? "categories" : "tags"], item] }));
    if (kind === "category") form.setValue("categoryId", item.id, { shouldDirty: true });
    else form.setValue("tagIds", [...new Set([...(form.getValues("tagIds") ?? []), item.id])], { shouldDirty: true });
  }

  // Saving is automatic, so pending input reads as "保存中…" rather than "未保存", which would suggest the
  // writer has to act.
  const savingLabel = saveState === "conflict" ? "版本冲突" : saveState === "error" ? (autoRetry ? "保存失败，将自动重试" : "保存失败") : saveState === "saving" || hasUnsaved ? "保存中…" : "已保存";
  const propertyFields = <>
    {/* Version and address moved here from the old title row. */}
    <p className="property-summary"><span>{statusLabels[article.status]} · 草稿第 {article.draft.number} 版</span><span className="mono">/posts/{draft.slug}</span></p>
    <div className="property-group">
      <label className="form-field">文章地址<input {...form.register("slug")} disabled={busy || !!pending} autoCapitalize="none" spellCheck={false} />{form.formState.errors.slug && <span className="form-error">{form.formState.errors.slug.message}</span>}</label>
      <details className="property-help disclosure"><summary>地址规则</summary><p>标题改名不会改变地址。修改已发布文章的地址，在再次发布时登记旧地址重定向。</p></details>
    </div>
    <div className="property-group">
      <label className="form-field">分类<select value={draft.categoryId ?? ""} disabled={busy || !!pending} onChange={event => form.setValue("categoryId", event.target.value || null, { shouldDirty: true })}><option value="">不分类</option>{taxonomy.categories.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
      <fieldset className="editor-tags"><legend>标签</legend><div className="tag-list">{taxonomy.tags.map(item => <button key={item.id} type="button" className="tag-chip" aria-pressed={draft.tagIds.includes(item.id)} aria-label={item.name} disabled={busy || !!pending} onClick={() => form.setValue("tagIds", draft.tagIds.includes(item.id) ? draft.tagIds.filter(id => id !== item.id) : [...draft.tagIds, item.id], { shouldDirty: true })}><span className="tag-text"><span className="tag-prefix" aria-hidden="true">#</span>{item.name}</span></button>)}</div>{!taxonomy.tags.length && <p className="muted">暂无标签</p>}</fieldset>
      <TaxonomyCreate added={added} />
    </div>
    <div className="property-group">
      <div className="property-group-heading"><h3>发布设置</h3><span>北京时间</span></div>
      <label className="pinned-control"><input type="checkbox" {...form.register("pinned")} disabled={busy || !!pending} />首页置顶</label>
      <label className="form-field">首次发布时间{article.firstPublishedAt ? <span className="property-date mono">{localDate(article.firstPublishedAt).replace("T", " ")}</span> : <input type="datetime-local" value={localDate(draft.publishedAt)} disabled={busy || !!pending} onChange={event => {
        const value = event.target.value;
        if (!value) { form.setValue("publishedAt", null, { shouldDirty: true }); return; }
        const instant = new Date(`${value.length === 16 ? `${value}:00` : value}+08:00`);
        if (!Number.isNaN(instant.getTime())) form.setValue("publishedAt", instant.toISOString(), { shouldDirty: true });
      }} />}</label>
      <details className="property-help disclosure"><summary>发布时间说明</summary><p>留空使用首次发布时刻。暂不支持定时发布，保存草稿不更新公开时间。</p></details>
    </div>
    {article.publishedRevisionId && <Link className="property-public-link" href={`/posts/${article.slug}`} target="_blank" rel="noopener">查看当前公开版</Link>}
  </>;

  return <section className="article-workspace" data-focus={focused} onCompositionStartCapture={() => composition(true)} onCompositionEndCapture={() => queueMicrotask(() => composition(false))}>
    {/* One full-width bar: the way back sits at the window edge; the title starts at the writing area's
        left edge, and the actions end at its right edge. The title row below it is gone. */}
    <div className="editor-command-bar">
      <nav className="editor-breadcrumb" aria-label="写作位置"><Link href="/admin/posts" className="editor-back" title="返回文章列表"><span aria-hidden="true">←</span><span className="editor-back-label">文章</span></Link></nav>
      <div className="editor-bar">
      <div className="editor-heading">
        {/* data-value feeds the invisible copy that sizes the field; size={1} keeps the input's own
            default width from overriding it. */}
        <label className="editor-title-label" data-value={draft.title || "无标题文章"}><span className="sr-only">文章标题</span><input className="editor-title" size={1} placeholder="无标题文章" title="点击修改标题" disabled={busy || !!pending} {...form.register("title")} /></label>
        <span className="status-badge" data-status={article.status}>{statusLabels[article.status]}</span>
      </div>
      <div className="editor-modes" role="group" aria-label="编辑器视图">{(["edit", "split", "preview"] as const).map(value => <button key={value} className="editor-mode" data-mode-choice={value} aria-pressed={mode === value} onClick={() => setMode(value)}>{value === "edit" ? "编辑" : value === "split" ? "分栏" : "预览"}</button>)}</div>
      <div className="editor-view-actions">
        <button className="text-button quiet" aria-pressed={focused} onClick={() => setFocused(!focused)}>{focused ? "退出专注" : "专注"}</button>
        <button className="text-button quiet" ref={propertiesTrigger} onClick={() => { if (focused) setFocused(false); setProperties(current => focused ? true : !current); }} aria-expanded={properties && !focused} aria-controls="article-properties">属性</button>
        <details className="editor-more" ref={moreMenu} onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.currentTarget.open = false; event.currentTarget.querySelector("summary")?.focus(); } }}><summary>更多</summary><div className="editor-more-menu" role="group" aria-label="文章操作">
          <button type="button" aria-expanded={history} aria-controls="revision-history" onClick={() => { setHistory(!history); if (moreMenu.current) moreMenu.current.open = false; }}>版本历史</button>
          <button type="button" onClick={() => { exportDraft(); if (moreMenu.current) moreMenu.current.open = false; }}>导出 Markdown</button>
          <hr />
          {article.publishedRevisionId
            ? <button type="button" className="danger" disabled={busy || composing} onClick={event => void prepare("unpublish", event.currentTarget)}>撤回文章</button>
            : <button type="button" className="danger" disabled={busy || composing} onClick={event => void prepare("recycle", event.currentTarget)}>移到回收站</button>}
        </div></details>
      </div>
      <div className="editor-actions">
        <span className={`save-status${saveState === "error" || saveState === "conflict" ? " error" : ""}`} role="status" data-testid="save-status" title={savingLabel} data-state={hasUnsaved && saveState === "saved" ? "dirty" : saveState}><span className="save-label">{savingLabel}</span>{savingLabel === "已保存" && <span className="sr-only">到 SQLite</span>}</span>
        <button className="btn btn-primary" disabled={busy || composing || !!pending || saveState === "conflict" || uploads > 0} title={uploads > 0 ? "图片上传完成后可发布" : undefined} onClick={event => void prepare("publish", event.currentTarget)}>发布</button>
      </div>
      </div>
    </div>
    {error && <div className="editor-error" role="alert"><p>{error}</p><p>{autoRetry ? "本地内容已保留，恢复连接后会自动保存。" : "本地内容已保留，可导出副本后再加载服务器版本。"}</p><div>{autoRetry && <button className="text-button" disabled={busy || composing} onClick={() => void flushRef.current()}>立即重试</button>}<button className="text-button" onClick={exportDraft}>导出本地副本</button>{saveState === "conflict" && mergeBase.current && <button className="text-button" disabled={busy} onClick={() => setMergeOpen(true)}>比较并合并冲突</button>}<button className="text-button" onClick={reload} disabled={busy}>加载服务器版本</button><Link href="/admin/login" target="_blank" rel="noopener">重新登录</Link></div></div>}
    {recovery && <div className="recovery-notice" role="status"><p>发现未提交的本地恢复副本；它不代表服务器已保存。</p><div><button className="text-button" onClick={() => { form.reset(recovery.draft); if (recovery.version !== version.current) { mergeBase.current = recovery.baseRevisionId ?? null; status("conflict"); setError("恢复副本基于较早版本，请先导出并与服务器版本核对，不能自动覆盖。"); } setRecovery(null); }}>恢复到编辑器</button><button className="text-button quiet" onClick={() => { setRecovery(null); try { sessionStorage.removeItem(recoveryKey); } catch { /* optional */ } }}>放弃副本</button></div></div>}
    <div className={`editor-workspace-grid${properties && !focused && !compact ? " with-properties" : ""}`}>
      <div className="editor-columns" data-mode={mode}>
        <section className="source-pane" aria-label="Markdown 编辑"><MarkdownEditor value={draft.markdown} onChange={value => form.setValue("markdown", value, { shouldDirty: true })} onComposition={composition} onUploads={setUploads} readOnly={busy || !!pending || mergeOpen} /></section>
        <MarkdownPreview draft={draft} taxonomy={taxonomy} composing={composing} publishedAt={article.firstPublishedAt} enabled={mode !== "edit"} />
      </div>
      {properties && !focused && !compact && <aside id="article-properties" className="article-properties" aria-label="文章属性"><div className="properties-heading"><h2>文章属性</h2><button className="text-button quiet" aria-label="关闭文章属性" onClick={() => { setProperties(false); propertiesTrigger.current?.focus(); }}>关闭</button></div>{propertyFields}</aside>}
    </div>
    {compact && <Dialog.Root open={properties && !focused} onOpenChange={setProperties}><Dialog.Portal><Dialog.Overlay className="dialog-overlay properties-overlay" /><Dialog.Content id="article-properties" className="properties-drawer article-properties" onCloseAutoFocus={event => { event.preventDefault(); propertiesTrigger.current?.focus(); }}><div className="properties-heading"><Dialog.Title>文章属性</Dialog.Title><Dialog.Close asChild><button className="text-button quiet">关闭</button></Dialog.Close></div><Dialog.Description className="sr-only">管理文章地址、分类、标签与发布设置。</Dialog.Description>{propertyFields}</Dialog.Content></Dialog.Portal></Dialog.Root>}
    {mergeOpen && mergeBase.current && <ArticleMerge id={initial.id} baseRevisionId={mergeBase.current} localDraft={complete(form.getValues())} taxonomy={taxonomy} close={() => setMergeOpen(false)} saved={result => { adopt(result, true); setMergeOpen(false); setError(""); void queryClient.invalidateQueries({ queryKey: ["revisions", initial.id] }); }} />}
    {history && <RevisionHistory id={initial.id} currentRevisionId={article.draft.id} busy={busy} restore={item => void restoreVersion(item)} />}
    <Dialog.Root open={!!pending} onOpenChange={open => { if (!open && !busy) setPending(null); }}><Dialog.Portal><Dialog.Overlay className="dialog-overlay" /><Dialog.Content className="confirm-dialog" onCloseAutoFocus={event => { event.preventDefault(); actionTrigger.current?.focus(); }} onEscapeKeyDown={event => { if (busy) event.preventDefault(); }} onPointerDownOutside={event => { if (busy) event.preventDefault(); }}>
      <Dialog.Title>{{ publish: "确认发布当前版本", unpublish: "确认撤回文章", recycle: "移到回收站" }[pending?.kind ?? "publish"]}</Dialog.Title>
      <Dialog.Description>{{ publish: `将发布草稿第 ${pending?.article.draft.number ?? ""} 版；只有此已确认快照会成为公开内容。`, unpublish: "撤回后公开页面和 API 返回 404。内容与历史版本仍保留。", recycle: "文章会从列表中移走，所有版本都保留，可以随时在回收站恢复。" }[pending?.kind ?? "publish"]}</Dialog.Description>
      {pending && <p className="publish-object"><strong>{pending.article.draft.title || "未填写标题"}</strong><span className="mono">/posts/{pending.article.draft.slug}</span></p>}
      <div className="dialog-actions"><Dialog.Close asChild><button className="btn btn-secondary" disabled={busy}>取消</button></Dialog.Close><button className={`btn ${pending?.kind === "publish" ? "btn-primary" : "btn-danger"}`} disabled={busy} onClick={confirmAction}>{busy ? "正在提交…" : { publish: "确认发布", unpublish: "确认撤回", recycle: "移到回收站" }[pending?.kind ?? "publish"]}</button></div>
    </Dialog.Content></Dialog.Portal></Dialog.Root>
  </section>;
}
