"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { ApiError, apiRequest } from "@/lib/api-client";
import { draftSchema, draftSignature, draftValues, type ArticleData, type DraftInput, type RevisionSummary, type SlugMode, type Taxonomy } from "@/lib/content";
import type { EditorLeaveDetail } from "@/lib/editor-navigation";
import type { WithUndo } from "@/lib/undo";
import type { TaxonomyOverview } from "@/lib/taxonomy";
import { MarkdownPreview } from "./markdown-preview";
import { RevisionHistory } from "./revision-history";
import { ArticleMerge } from "./article-merge";
import { statusLabels } from "@/lib/admin-format";
import { overviewKey } from "./shell/sidebar";
import { Menu, type MenuEntry } from "./ui/popover";
import { useToast } from "./ui/toast";
import { ArticleHeading } from "./editor/article-heading";
import { liveCategories, liveTags, useTaxonomy } from "./editor/taxonomy-state";

const MarkdownEditor = dynamic(() => import("./markdown-editor"), { ssr: false, loading: () => <p className="muted editor-loading">正在加载 Markdown 编辑器…</p> });
type SaveState = "saved" | "dirty" | "saving" | "error" | "conflict";
type Action = "publish" | "unpublish" | "recycle";
const recoverySchema = z.object({ version: z.number().int().positive(), baseRevisionId: z.uuid().optional(), draft: draftSchema.extend({ slug: z.string().max(100) }) });
// The draft as the form holds it: the address may be empty while it follows the title.
const formSchema = draftSchema.extend({ slug: z.string().trim().max(100) });

function complete(value: z.input<typeof draftSchema>): DraftInput {
  return { title: value.title ?? "", slug: value.slug ?? "", markdown: value.markdown ?? "", categoryId: value.categoryId ?? null, tagIds: value.tagIds ?? [], pinned: value.pinned ?? false, publishedAt: value.publishedAt ?? null };
}

export function ArticleEditor({ initial, initialTaxonomy }: { initial: ArticleData; initialTaxonomy: TaxonomyOverview }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const toast = useToast();
  const form = useForm<z.input<typeof formSchema>, unknown, DraftInput>({ resolver: zodResolver(formSchema), defaultValues: draftValues(initial.draft) });
  const watched = useWatch({ control: form.control });
  const draft = complete(watched as z.input<typeof draftSchema>);
  const signature = draftSignature(draft);
  const [article, setArticle] = useState(initial);
  // Live categories and tags, shared with the sidebar and the tag table (one query).
  const taxonomyQuery = useTaxonomy(initialTaxonomy);
  const taxonomy: Taxonomy = { categories: liveCategories(taxonomyQuery.data), tags: liveTags(taxonomyQuery.data) };
  const [mode, setMode] = useState<"edit" | "split" | "preview">("split");
  const [focused, setFocused] = useState(false);
  const [history, setHistory] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const mergeBase = useRef<string | null>(initial.draft.id);
  // How the address is kept: "auto" follows the title until first published. Sent with each save.
  const [slugMode, setSlugMode] = useState<SlugMode>(initial.slugMode);
  const slugModeRef = useRef(slugMode);
  slugModeRef.current = slugMode;
  const [slugError, setSlugError] = useState("");
  const bodyFocus = useRef<() => void>(() => undefined);
  const [composing, setComposing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [error, setError] = useState("");
  const [savedSignature, setSavedSignature] = useState(draftSignature(draftValues(initial.draft)));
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
  const recoveryKey = `limpid:unsubmitted:${initial.id}`;
  const hasUnsaved = signature !== savedSignature || slugMode !== serverArticle.current.slugMode;

  useEffect(() => {
    const single = window.matchMedia("(max-width: 900px)");
    const sync = () => { if (single.matches) setMode(current => current === "split" ? "edit" : current); };
    sync(); single.addEventListener("change", sync);
    return () => single.removeEventListener("change", sync);
  }, []);
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key === "\\") { event.preventDefault(); setFocused(value => !value); return; }
      if (focused && event.key === "Escape" && !event.defaultPrevented) setFocused(false);
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, [focused]);

  const save = useMutation({ mutationFn: (body: { expectedVersion: number; draft: DraftInput; slugMode: SlugMode }) => apiRequest<ArticleData>(`/api/admin/posts/${initial.id}/draft`, { method: "PUT", body: JSON.stringify(body) }) });
  const act = useMutation({ mutationFn: ({ action, body }: { action: Action; body: Record<string, unknown> }) => apiRequest<WithUndo<ArticleData>>(`/api/admin/posts/${initial.id}/${action}`, { method: "POST", body: JSON.stringify(body) }) });
  const restore = useMutation({ mutationFn: (body: { expectedVersion: number; revisionId: string }) => apiRequest<WithUndo<ArticleData>>(`/api/admin/posts/${initial.id}/restore`, { method: "POST", body: JSON.stringify(body) }) });

  function status(value: SaveState) { stateRef.current = value; setSaveState(value); }
  function adopt(result: ArticleData, reset = false) {
    serverArticle.current = result; version.current = result.version; mergeBase.current = result.draft.id; setArticle(result);
    setSlugMode(result.slugMode); slugModeRef.current = result.slugMode;
    // The server may have made the address from the title; show it without counting it as an edit.
    if (!reset && form.getValues("slug") !== result.draft.slug && (result.slugMode === "auto" || !form.getValues("slug"))) form.setValue("slug", result.draft.slug);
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
          const parsed = formSchema.safeParse(form.getValues());
          if (!parsed.success) {
            await form.trigger(); setAutoRetry(false); status("error"); setError(parsed.error.issues[0]?.message ?? "属性需要修正后才能保存。"); return null;
          }
          const mode = slugModeRef.current;
          const snapshot = draftSignature(parsed.data);
          if (snapshot === lastSaved.current && mode === serverArticle.current.slugMode) { setAutoRetry(false); status("saved"); return serverArticle.current; }
          status("saving"); setError(""); setSlugError("");
          const result = await save.mutateAsync({ expectedVersion: version.current, draft: parsed.data, slugMode: mode });
          adopt(result);
          lastSaved.current = draftSignature(draftValues(result.draft)); setSavedSignature(lastSaved.current);
          retries.current = 0; dirtySince.current = null; setAutoRetry(false);
          if (draftSignature(complete(form.getValues())) === lastSaved.current && slugModeRef.current === result.slugMode) {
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
        // An address someone else has is shown beside the address, not as a banner.
        if (failure instanceof ApiError && failure.details?.field === "slug") { setSlugError(failure.message); setError(""); }
        else setError(failure instanceof Error ? failure.message : "保存失败。当前编辑内容仍保留在编辑器中。");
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
  }, [signature, savedSignature, slugMode, composing, busy, saveState === "conflict"]);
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
      if (!busy) void flushRef.current();
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [busy]);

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
  const refreshLists = async () => {
    await Promise.all([queryClient.invalidateQueries({ queryKey: ["admin-posts"] }), queryClient.invalidateQueries({ queryKey: overviewKey }), queryClient.invalidateQueries({ queryKey: ["trash"] }), queryClient.invalidateQueries({ queryKey: ["revisions", initial.id] })]);
  };
  /** Publish, withdraw or recycle at once (plan 8): save to the latest first, then act; the toast
   *  offers undo. Recycling leaves for the list. */
  async function run(action: Action) {
    if (busy) return;
    setBusy(true); setError("");
    try {
      const current = await flushRef.current();
      if (!current) { if (stateRef.current === "dirty") setError("还有没保存上的输入，请结束输入后再试。"); return; }
      const result = await act.mutateAsync({ action, body: action === "publish" ? { expectedVersion: current.version, revisionId: current.draft.id } : { expectedVersion: current.version } });
      const title = current.draft.title || "未命名草稿";
      if (action === "recycle") {
        try { sessionStorage.removeItem(recoveryKey); } catch { /* optional */ }
        await refreshLists();
        toast.show({ message: `《${title}》已移到回收站`, undo: result.undo, after: refreshLists });
        router.push("/admin/posts");
        return;
      }
      adopt(result);
      await refreshLists();
      // After an undo the editor reloads the article, so the button and the address show what is true.
      const after = async () => { adopt(await apiRequest<ArticleData>(`/api/admin/posts/${initial.id}`), false); await refreshLists(); };
      toast.show(action === "publish"
        ? { message: `已发布《${title}》`, link: { label: "查看", href: `/posts/${result.slug}`, external: true }, undo: result.undo, after }
        : { message: `《${title}》已撤回`, undo: result.undo, after });
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 409 && failure.details?.currentVersion !== undefined) status("conflict");
      setError(failure instanceof Error ? failure.message : "操作没有完成。");
    } finally { setBusy(false); }
  }
  /** Restore an old version as the new draft at once (the current one is saved first); undoable. */
  async function restoreVersion(item: RevisionSummary) {
    setBusy(true); setError("");
    try {
      const current = await flushRef.current(); if (!current) return;
      const result = await restore.mutateAsync({ expectedVersion: current.version, revisionId: item.id });
      adopt(result, true); setHistory(false);
      await refreshLists();
      toast.show({ message: `已恢复第 ${item.number} 版为草稿`, undo: result.undo, after: async () => { adopt(await apiRequest<ArticleData>(`/api/admin/posts/${initial.id}`), true); await refreshLists(); } });
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 409 && failure.details?.currentVersion !== undefined) status("conflict");
      setError(failure instanceof Error ? failure.message : "恢复失败。");
    } finally { setBusy(false); }
  }
  /** Load the server's version. What is typed here is saved first as a version of its own (plan 5.10),
   *  so nothing is lost and there is nothing to ask. */
  async function reload() {
    setBusy(true); setError("");
    try {
      const local = complete(form.getValues());
      const server = await apiRequest<ArticleData>(`/api/admin/posts/${initial.id}`);
      if (draftSignature(local) !== draftSignature(draftValues(server.draft))) {
        const kept = await apiRequest<ArticleData>(`/api/admin/posts/${initial.id}/draft`, { method: "PUT", body: JSON.stringify({ expectedVersion: server.version, draft: { ...local, slug: local.slug || server.draft.slug }, slugMode: "manual" }) });
        const back = await apiRequest<WithUndo<ArticleData>>(`/api/admin/posts/${initial.id}/restore`, { method: "POST", body: JSON.stringify({ expectedVersion: kept.version, revisionId: server.draft.id }) });
        adopt(back, true);
        toast.show({ message: `已载入服务器版本；你的内容存为第 ${kept.draft.number} 版，可在版本历史里找到` });
      } else adopt(server, true);
      await refreshLists();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "加载失败。"); }
    finally { setBusy(false); }
  }
  function exportDraft() {
    const value = complete(form.getValues());
    const metadata = ["---", `title: ${JSON.stringify(value.title)}`, `slug: ${JSON.stringify(value.slug)}`, `category: ${JSON.stringify(taxonomy.categories.find(item => item.id === value.categoryId)?.slug ?? null)}`, `tags: ${JSON.stringify(taxonomy.tags.filter(item => value.tagIds.includes(item.id)).map(item => item.slug))}`, `pinned: ${value.pinned}`, `publishedAt: ${JSON.stringify(value.publishedAt)}`, "---", "", value.markdown];
    const url = URL.createObjectURL(new Blob([metadata.join("\n")], { type: "text/markdown;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = `${value.slug.replace(/[^a-z0-9-]/g, "").slice(0, 80) || "article"}--local-draft.md`;
    link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  // Saving is automatic, so pending input reads as "保存中…" rather than "未保存", which would suggest the
  // writer has to act. "已保存" fades to a dot after a moment (CSS).
  const savingLabel = saveState === "conflict" ? "版本冲突" : saveState === "error" ? (autoRetry ? "离线，恢复后自动保存" : "保存失败") : saveState === "saving" || hasUnsaved ? "保存中…" : "已保存";
  const set = <K extends keyof DraftInput>(key: K, value: DraftInput[K]) => form.setValue(key, value as never, { shouldDirty: true });
  const publishedNow = article.status === "published" || article.status === "changed";
  // The primary button says what publishing would do (plan 5.8).
  const primary = uploads > 0 ? { label: `等 ${uploads} 张图片…`, disabled: true, quiet: false }
    : article.status === "published" && !hasUnsaved ? { label: "已发布", disabled: true, quiet: true }
    : article.status === "draft" ? { label: "发布", disabled: false, quiet: false }
    : article.status === "withdrawn" ? { label: "重新发布", disabled: false, quiet: false }
    : { label: "更新公开版", disabled: false, quiet: false };
  const more: MenuEntry[] = [
    { label: focused ? "退出专注" : "专注写作", hint: "Ctrl \\", onSelect: () => setFocused(value => !value) },
    { label: "版本历史", onSelect: () => setHistory(true) },
    { label: "导出 Markdown", onSelect: exportDraft },
    ...(publishedNow ? [{ label: "复制公开链接", onSelect: () => { void navigator.clipboard?.writeText(new URL(`/posts/${article.slug}`, location.origin).href).then(() => toast.show({ message: "已复制公开链接" })); } }] : []),
    { kind: "separator" },
    publishedNow
      ? { label: "撤回", tone: "danger", disabled: busy || composing, onSelect: () => void run("unpublish") }
      : { label: "移到回收站", tone: "danger", disabled: busy || composing, onSelect: () => void run("recycle") }
  ];

  return <section className="article-workspace" data-focus={focused} data-history={history || undefined} onCompositionStartCapture={() => composition(true)} onCompositionEndCapture={() => queueMicrotask(() => composition(false))}>
    <div className="editor-command-bar">
      <div className="editor-bar">
        <nav className="editor-breadcrumb" aria-label="写作位置"><Link href="/admin/posts" className="editor-back" title="返回文章列表"><span aria-hidden="true">←</span><span className="editor-back-label">文章</span></Link></nav>
        <span className="editor-crumb"><Link href="/admin/posts">文章</Link><span aria-hidden="true"> / </span><Link href={`/admin/posts?status=${article.status}`}>{statusLabels[article.status]}</Link></span>
        <div className="editor-modes" role="group" aria-label="编辑器视图">{(["edit", "split", "preview"] as const).map(value => <button key={value} className="editor-mode" data-mode-choice={value} aria-pressed={!history && mode === value} onClick={() => { setHistory(false); setMode(value); }}>{value === "edit" ? "编辑" : value === "split" ? "分栏" : "预览"}</button>)}</div>
        <div className="editor-actions">
          <span className={`save-status${saveState === "error" || saveState === "conflict" ? " error" : ""}`} role="status" data-testid="save-status" title={savingLabel} data-state={hasUnsaved && saveState === "saved" ? "dirty" : saveState}><span className="save-label">{savingLabel}</span>{savingLabel === "已保存" && <span className="sr-only">到 SQLite</span>}</span>
          {focused && <button type="button" className="text-button quiet editor-focus-exit" aria-pressed="true" onClick={() => setFocused(false)}>退出专注</button>}
          <button className={`btn ${primary.quiet ? "btn-secondary editor-published" : "btn-primary"}`} data-changed={article.status === "changed" || undefined} title={article.status === "changed" ? "有未发布的修改" : primary.quiet ? "公开版就是当前草稿" : undefined}
            disabled={primary.disabled || busy || composing || saveState === "conflict"} onClick={() => void run("publish")}>{primary.label}</button>
          {primary.quiet && <a className="editor-public-link" href={`/posts/${article.slug}`} target="_blank" rel="noopener">查看公开版<span aria-hidden="true"> ↗</span></a>}
          <Menu label="文章操作" items={more} trigger={<button type="button" className="lk-icon-button editor-more-button" aria-label="更多操作">⋯</button>} />
        </div>
      </div>
    </div>
    {(error || saveState === "conflict") && <div className="editor-alert" role="alert" data-tone={saveState === "conflict" ? "conflict" : "error"}>
      <span>{saveState === "conflict" ? "另一个窗口保存了更新的版本" : error}</span>
      {autoRetry && <button className="text-button" disabled={busy || composing} onClick={() => void flushRef.current()}>立即重试</button>}
      {saveState === "conflict" && mergeBase.current && <button className="text-button" disabled={busy} onClick={() => setMergeOpen(true)}>比较并合并</button>}
      {(saveState === "conflict" || (!autoRetry && error)) && <button className="text-button" onClick={() => void reload()} disabled={busy}>载入那个版本</button>}
      {!autoRetry && error && <button className="text-button quiet" onClick={exportDraft}>导出副本</button>}
      {/(登录|401)/.test(error) && <Link href="/admin/login" target="_blank" rel="noopener">重新登录</Link>}
    </div>}
    {recovery && <div className="editor-alert" role="status" data-tone="notice"><span>有一份没保存上的内容</span><button className="text-button" onClick={() => { form.reset(recovery.draft); if (recovery.version !== version.current) { mergeBase.current = recovery.baseRevisionId ?? null; status("conflict"); } setRecovery(null); }}>放回编辑器</button><button className="text-button quiet" onClick={() => { setRecovery(null); try { sessionStorage.removeItem(recoveryKey); } catch { /* optional */ } }}>丢掉</button></div>}
    {history
      ? <RevisionHistory id={initial.id} currentRevisionId={article.draft.id} publishedRevisionId={article.publishedRevisionId} taxonomy={taxonomy} busy={busy} restore={item => void restoreVersion(item)} close={() => setHistory(false)} />
      : <>
        <ArticleHeading draft={draft} slugMode={slugMode} firstPublishedAt={article.firstPublishedAt} publicSlug={article.firstPublishedAt ? article.slug : null} slugError={slugError} disabled={busy || mergeOpen}
          set={set} setSlug={(slug, mode) => { setSlugError(""); setSlugMode(mode); slugModeRef.current = mode; form.setValue("slug", slug, { shouldDirty: true }); }} toBody={() => bodyFocus.current()} />
        <div className="editor-columns" data-mode={mode}>
          <section className="source-pane" aria-label="Markdown 编辑"><MarkdownEditor value={draft.markdown} onChange={value => form.setValue("markdown", value, { shouldDirty: true })} onComposition={composition} onUploads={setUploads} focusRef={bodyFocus} readOnly={busy || mergeOpen} /></section>
          <MarkdownPreview draft={draft} taxonomy={taxonomy} composing={composing} publishedAt={article.firstPublishedAt} enabled={mode !== "edit"} />
        </div>
      </>}
    {mergeOpen && mergeBase.current && <ArticleMerge id={initial.id} baseRevisionId={mergeBase.current} localDraft={complete(form.getValues())} taxonomy={taxonomy} close={() => setMergeOpen(false)} saved={result => { adopt(result, true); setMergeOpen(false); setError(""); void queryClient.invalidateQueries({ queryKey: ["revisions", initial.id] }); }} />}
  </section>;
}
