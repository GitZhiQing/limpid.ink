"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AboutData, LineBreaks, SettingsData } from "@/lib/management";
import { lineBreakLabel } from "./line-break-options";
import { z } from "zod";
import { ApiError, apiRequest } from "@/lib/api-client";
import { draftSchema, draftSignature, draftValues, type ArticleData, type DraftInput, type RevisionSummary, type SlugMode, type Taxonomy } from "@/lib/content";
import type { EditorLeaveDetail } from "@/lib/editor-navigation";
import type { WithUndo } from "@/lib/undo";
import type { TaxonomyOverview } from "@/lib/taxonomy";
import { MarkdownPreview, PreviewLineBreaks } from "./markdown-preview";
import { RevisionHistory } from "./revision-history";
import { ArticleMerge } from "./article-merge";
import { statusLabels } from "@/lib/admin-format";
import { overviewKey } from "./shell/new-article";
import { Menu, type MenuEntry } from "./ui/popover";
import { useToast } from "./ui/toast";
import { ArticleHeading } from "./editor/article-heading";
import { liveCategories, liveTags, useTaxonomy } from "./editor/taxonomy-state";
import { useScrollSync } from "./editor/scroll-sync";
import { Splitter } from "./editor/splitter";
import { EDITOR_SPLIT_COOKIE, EDITOR_SPLIT_KEY, EDITOR_VIEW_COOKIE, EDITOR_VIEW_KEY, clampSplit, editorViews, type EditorView } from "@/lib/editor-view";
import { EditorOutline } from "./editor/outline";
import type { EditorHandle } from "./markdown-editor";
import { Icon } from "../icon";

const MarkdownEditor = dynamic(() => import("./markdown-editor"), { ssr: false, loading: () => <p className="editor-loading">正在加载编辑器…</p> });
type Mode = EditorView;
/** The view is kept per browser, not per article. */
const modes = editorViews;
type SaveState = "saved" | "dirty" | "saving" | "error" | "conflict";
type Action = "publish" | "unpublish" | "recycle";
/** Save a browser preference for both the next page load and the server-rendered first paint. */
function persistPreference(storageKey: string, cookie: string, value: string) {
  try { localStorage.setItem(storageKey, value); } catch { /* the default is fine */ }
  document.cookie = `${cookie}=${encodeURIComponent(value)}; Max-Age=31536000; Path=/; SameSite=Lax`;
}
const recoverySchema = z.object({ version: z.number().int().positive(), baseRevisionId: z.uuid().optional(), draft: draftSchema.extend({ slug: z.string().max(100) }) });
// The draft as the form holds it: the address may be empty while it follows the title.
const formSchema = draftSchema.extend({ slug: z.string().trim().max(100) });

function complete(value: z.input<typeof draftSchema>): DraftInput {
  return { title: value.title ?? "", slug: value.slug ?? "", markdown: value.markdown ?? "", categoryId: value.categoryId ?? null, tagIds: value.tagIds ?? [], pinned: value.pinned ?? false, publishedAt: value.publishedAt ?? null };
}

// A fixed page shares the writing surface and save loop, not post identity, taxonomy or history.
type EditorDocument = Pick<ArticleData, "id" | "version" | "slug" | "slugMode" | "status" | "firstPublishedAt" | "publishedRevisionId"> & {
  draft: DraftInput & { id: string };
};
function aboutDocument({ version, markdown, changed }: AboutData): EditorDocument {
  return {
    id: "about", version, slug: "about", slugMode: "manual", status: changed ? "changed" : "published",
    firstPublishedAt: null, publishedRevisionId: null,
    draft: { id: String(version), title: "关于", slug: "about", markdown, categoryId: null, tagIds: [], pinned: false, publishedAt: null }
  };
}
type EditorProps = { initialLineBreaks: LineBreaks; initialView: EditorView; initialSplit: number } & (
  | { initial: ArticleData; initialTaxonomy: TaxonomyOverview; about?: never }
  | { about: AboutData; initial?: never; initialTaxonomy?: never }
);
export function ArticleEditor(props: EditorProps) {
  const { initialTaxonomy, initialLineBreaks, initialView, initialSplit } = props;
  const isAbout = !!props.about;
  const initial = props.about ? aboutDocument(props.about) : props.initial;
  const router = useRouter();
  const queryClient = useQueryClient();
  const toast = useToast();
  const settings = useQuery({
    queryKey: ["site-settings"], queryFn: ({ signal }) => apiRequest<SettingsData>("/api/admin/settings", { signal }),
    refetchOnWindowFocus: "always", staleTime: 30_000
  });
  const lineBreaks = settings.data?.values.lineBreaks ?? initialLineBreaks;
  const lineBreaksSave = useMutation({
    mutationFn: async (next: LineBreaks) => {
      const result = await settings.refetch();
      if (!result.isSuccess || !result.data) throw new Error("读取换行设置失败，请重试。");
      const { aboutMarkdown: _, ...preferences } = result.data.values;
      return apiRequest<SettingsData>("/api/admin/settings", {
        method: "PUT", body: JSON.stringify({ expectedVersion: result.data.version, values: { ...preferences, lineBreaks: next } })
      });
    },
    onSuccess: result => {
      queryClient.setQueryData(["site-settings"], result);
      toast.show({ message: `${lineBreakLabel}：${result.values.lineBreaks === "strict" ? "已开启" : "已关闭"}` });
    },
    onError: failure => toast.show({ message: failure instanceof Error ? failure.message : "保存换行设置失败。", tone: "error" })
  });
  const form = useForm<z.input<typeof formSchema>, unknown, DraftInput>({ resolver: zodResolver(formSchema), defaultValues: draftValues(initial.draft) });
  const watched = useWatch({ control: form.control });
  const draft = complete(watched as z.input<typeof draftSchema>);
  const signature = draftSignature(draft);
  const [article, setArticle] = useState(initial);
  // Moderation takes effect immediately and is independent of draft saves and publication.
  const [commentsEnabled, setCommentsEnabled] = useState(props.initial?.commentsEnabled ?? false);
  const toggleComments = useMutation({
    mutationFn: (enabled: boolean) => apiRequest<{ enabled: boolean; siteEnabled: boolean }>(`/api/admin/posts/${initial.id}/comments`, {
      method: "PUT", body: JSON.stringify({ enabled })
    }),
    onSuccess: ({ enabled, siteEnabled }) => {
      setCommentsEnabled(enabled);
      toast.show({ message: !enabled ? "已关闭本文评论" : siteEnabled ? "已开启本文评论" : "已允许本文评论，全站评论仍关闭，可在设置中开启" });
    },
    onError: error => toast.show({ message: error.message, tone: "error" })
  });
  // Live categories and tags, shared with the sidebar and the tag table (one query).
  const taxonomyQuery = useTaxonomy(initialTaxonomy);
  const taxonomy: Taxonomy = { categories: liveCategories(taxonomyQuery.data), tags: liveTags(taxonomyQuery.data) };
  const [mode, setModeState] = useState<Mode>(initialView);
  const listQuery = useSearchParams().toString();
  const listHref = `/admin/posts${listQuery ? `?${listQuery}` : ""}`;
  // Read by the shortcuts, whose listener is not renewed on every view change.
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const [split, setSplit] = useState(initialSplit);
  const [cursorLine, setCursorLine] = useState<number | null>(null);
  const editorHandle = useRef<EditorHandle | null>(null);
  const sourcePane = useRef<HTMLDivElement>(null);
  const previewPane = useRef<HTMLDivElement>(null);
  /** A line to go to once the edit view is showing (a double click in the preview view). */
  const pendingLine = useRef<number | null>(null);
  /** Switching views keeps the place: the source line at the top of what was showing (0: the top). */
  const reveal = useRef<{ line: number; until: number } | null>(null);
  const [focused, setFocused] = useState(false);
  const [history, setHistory] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const mergeBase = useRef<string | null>(isAbout ? null : initial.draft.id);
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
  const flight = useRef<Promise<EditorDocument | null> | null>(null);
  const flushRef = useRef<(chase?: boolean) => Promise<EditorDocument | null>>(async () => null);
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

  // Start with the article list and one writing surface. Preserve an explicit view preference.
  const narrow = () => window.matchMedia("(max-width: 900px)").matches;
  function setMode(value: Mode) {
    const next = value === "split" && narrow() ? "edit" : value;
    const line = topLine();
    reveal.current = line === null ? null : { line, until: Date.now() + 2000 };
    setModeState(next);
    persistPreference(EDITOR_VIEW_KEY, EDITOR_VIEW_COOKIE, next);
  }
  useEffect(() => {
    let stored: string | null = null, ratio: string | null = null;
    try { stored = localStorage.getItem(EDITOR_VIEW_KEY); ratio = localStorage.getItem(EDITOR_SPLIT_KEY); } catch { /* defaults */ }
    const single = window.matchMedia("(max-width: 900px)");
    const wanted = modes.includes(stored as Mode) ? stored as Mode : initialView;
    setModeState(wanted === "split" && single.matches ? "edit" : wanted);
    persistPreference(EDITOR_VIEW_KEY, EDITOR_VIEW_COOKIE, wanted);
    const value = ratio ? clampSplit(Number(ratio)) : initialSplit;
    setSplit(value);
    persistPreference(EDITOR_SPLIT_KEY, EDITOR_SPLIT_COOKIE, String(value));
    const sync = () => setModeState(current => single.matches && current === "split" ? "edit" : current);
    single.addEventListener("change", sync);
    return () => single.removeEventListener("change", sync);
  }, [initialSplit, initialView]);
  /** The first source line showing at the top of the visible side; 0 when that side is at its top. */
  function topLine(): number | null {
    const view = editorHandle.current?.view;
    const source = sourcePane.current, preview = previewPane.current;
    if (modeRef.current !== "preview") {
      if (!view || !source) return null;
      if (source.scrollTop < 40) return 0;
      const block = view.lineBlockAtHeight(source.getBoundingClientRect().top - view.documentTop + 8);
      return view.state.doc.lineAt(block.from).number;
    }
    if (!preview) return null;
    if (preview.scrollTop < 40) return 0;
    const top = preview.getBoundingClientRect().top;
    for (const block of preview.querySelectorAll<HTMLElement>(".prose [data-line]")) if (block.getBoundingClientRect().bottom > top + 8) return Number(block.dataset.line);
    return null;
  }
  /** Scroll the side now showing to `reveal`. The preview may still be rendering: it is tried again
   *  when a render lands, for a moment after the switch. */
  function showReveal(side: "source" | "preview") {
    const target = reveal.current;
    if (!target || Date.now() > target.until) { reveal.current = null; return; }
    const view = editorHandle.current?.view;
    if (side === "source") {
      const pane = sourcePane.current;
      if (!pane || !view) return;
      if (!target.line) { pane.scrollTop = 0; return; }
      const line = view.state.doc.line(Math.min(target.line, view.state.doc.lines));
      pane.scrollTop += view.documentTop + view.lineBlockAt(line.from).top - pane.getBoundingClientRect().top - 8;
      return;
    }
    const pane = previewPane.current;
    if (!pane) return;
    if (!target.line) { pane.scrollTop = 0; return; }
    let best: HTMLElement | null = null;
    for (const block of pane.querySelectorAll<HTMLElement>(".prose [data-line]")) { if (Number(block.dataset.line) <= target.line) best = block; else break; }
    if (best) pane.scrollTop += best.getBoundingClientRect().top - pane.getBoundingClientRect().top - 16;
  }
  useLayoutEffect(() => {
    if (!reveal.current) return;
    // CodeMirror measures again once it is visible; scroll after that.
    const frame = requestAnimationFrame(() => {
      if (mode === "preview") showReveal("preview");
      else { showReveal("source"); if (mode === "edit") reveal.current = null; }
    });
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);
  // Once the writer scrolls the side now showing, the place is theirs: stop putting it back.
  useEffect(() => {
    const panes = [sourcePane.current, previewPane.current].filter((pane): pane is HTMLDivElement => !!pane);
    const release = () => { reveal.current = null; };
    for (const pane of panes) for (const name of ["wheel", "touchstart", "keydown", "pointerdown"]) pane.addEventListener(name, release, { passive: true });
    return () => { for (const pane of panes) for (const name of ["wheel", "touchstart", "keydown", "pointerdown"]) pane.removeEventListener(name, release); };
  }, [mode, history]);
  useEffect(() => {
    if (mode !== "edit" || pendingLine.current === null) return;
    const line = pendingLine.current;
    pendingLine.current = null;
    requestAnimationFrame(() => editorHandle.current?.goToLine(line));
  }, [mode]);
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key === "\\") { event.preventDefault(); setFocused(value => !value); return; }
      // Ctrl/⌘ Alt 1 / 2 / 3: edit, split, preview. By key position, since Alt changes the character.
      const digit = /^Digit([123])$/.exec(event.code);
      if ((event.ctrlKey || event.metaKey) && event.altKey && !event.shiftKey && digit) {
        event.preventDefault(); setHistory(false); setMode(modes[Number(digit[1]) - 1]); return;
      }
      if (focused && event.key === "Escape" && !event.defaultPrevented) setFocused(false);
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, [focused]);

  const save = useMutation({ mutationFn: async (body: { expectedVersion: number; draft: DraftInput; slugMode: SlugMode }): Promise<EditorDocument> => {
    if (isAbout) return aboutDocument(await apiRequest<AboutData>("/api/admin/about", {
      method: "PUT", body: JSON.stringify({ expectedVersion: body.expectedVersion, markdown: body.draft.markdown })
    }));
    return apiRequest<ArticleData>(`/api/admin/posts/${initial.id}/draft`, { method: "PUT", body: JSON.stringify(body) });
  } });
  const act = useMutation({ mutationFn: ({ action, body }: { action: Action; body: Record<string, unknown> }) => apiRequest<WithUndo<ArticleData>>(`/api/admin/posts/${initial.id}/${action}`, { method: "POST", body: JSON.stringify(body) }) });
  const restore = useMutation({ mutationFn: (body: { expectedVersion: number; revisionId: string }) => apiRequest<WithUndo<ArticleData>>(`/api/admin/posts/${initial.id}/restore`, { method: "POST", body: JSON.stringify(body) }) });

  function status(value: SaveState) { stateRef.current = value; setSaveState(value); }
  function adopt(result: EditorDocument, reset = false) {
    serverArticle.current = result; version.current = result.version; mergeBase.current = isAbout ? null : result.draft.id; setArticle(result);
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
  async function flushSave(chase = true): Promise<EditorDocument | null> {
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
            if (isAbout) {
              void queryClient.invalidateQueries({ queryKey: ["media"] });
              return result;
            }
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
  /** Publish, withdraw or recycle at once: save to the latest first, then act; the toast
   *  offers undo. Recycling leaves for the list. */
  async function run(action: Action) {
    if (busy) return;
    setBusy(true); setError("");
    try {
      const current = await flushRef.current();
      if (!current) { if (stateRef.current === "dirty") setError("还有没保存上的输入，请结束输入后再试。"); return; }
      if (isAbout) {
        if (action !== "publish") return;
        const published = await apiRequest<AboutData>("/api/admin/about", { method: "POST", body: JSON.stringify({ expectedVersion: current.version }) });
        adopt(aboutDocument(published));
        void queryClient.invalidateQueries({ queryKey: ["site-settings"] });
        void queryClient.invalidateQueries({ queryKey: ["media"] });
        toast.show({ message: "关于页已更新", link: { label: "查看", href: "/about", external: true } });
        return;
      }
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
  /** Posts can retain local input in history; fixed pages must ask before replacing it. */
  async function reload() {
    if (isAbout && hasUnsaved && !window.confirm("载入最新草稿会替换当前输入。需要保留时，请先导出副本。确定载入？")) return;
    setBusy(true); setError("");
    try {
      if (isAbout) {
        adopt(aboutDocument(await apiRequest<AboutData>("/api/admin/about")), true);
        return;
      }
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
    const url = URL.createObjectURL(new Blob([isAbout ? value.markdown : metadata.join("\n")], { type: "text/markdown;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = isAbout ? "about.md" : `${value.slug.replace(/[^a-z0-9-]/g, "").slice(0, 80) || "article"}--local-draft.md`;
    link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  // Saving is automatic, so pending input reads as "保存中…" rather than "未保存", which would suggest the
  // writer has to act. The published state already implies that the draft is saved.
  const saveProblem = saveState === "conflict" || saveState === "error";
  const saving = saveState === "saving" || hasUnsaved;
  const savingLabel = saveState === "conflict" ? "版本冲突" : saveState === "error" ? (autoRetry ? "离线，恢复后自动保存" : "保存失败") : saving ? "保存中…" : "已保存";
  const set = <K extends keyof DraftInput>(key: K, value: DraftInput[K]) => form.setValue(key, value as never, { shouldDirty: true });
  const publishedNow = article.status === "published" || article.status === "changed";
  // The primary button says what publishing would do.
  const primary = uploads > 0 ? { label: `等 ${uploads} 张图片…`, disabled: true, quiet: false }
    : article.status === "published" && !hasUnsaved ? { label: "已发布", disabled: true, quiet: true }
    : article.status === "draft" ? { label: "发布", disabled: false, quiet: false }
    : article.status === "withdrawn" ? { label: "重新发布", disabled: false, quiet: false }
    : { label: "更新公开版", disabled: false, quiet: false };
  const follow = useScrollSync({ source: sourcePane, preview: previewPane, view: () => editorHandle.current?.view ?? null, active: mode === "split" && !history });
  /** A double click in the preview: that line in the source, caret at its start. */
  function toLine(line: number) {
    if (mode === "split") { editorHandle.current?.goToLine(line); return; }
    pendingLine.current = line; setMode("edit");
  }
  const publicHref = isAbout ? "/about" : `/posts/${article.slug}`;
  const heading = isAbout ? <header className="lk-heading"><h1 className="lk-title lk-about-title">关于</h1></header>
    : <ArticleHeading draft={draft} slugMode={slugMode} firstPublishedAt={article.firstPublishedAt} publicSlug={article.firstPublishedAt ? article.slug : null} slugError={slugError} disabled={busy || mergeOpen}
    set={set} setSlug={(slug, mode) => { setSlugError(""); setSlugMode(mode); slugModeRef.current = mode; form.setValue("slug", slug, { shouldDirty: true }); }}
    toBody={() => { if (mode === "preview") setMode("edit"); requestAnimationFrame(() => bodyFocus.current()); }} />;
  const more: MenuEntry[] = [
    { kind: "switch", label: lineBreakLabel, checked: lineBreaks === "strict", disabled: lineBreaksSave.isPending, onChange: checked => lineBreaksSave.mutate(checked ? "strict" : "preserve") },
    isAbout ? { kind: "link", label: "查看关于页", href: publicHref, external: true } : { label: "版本历史", onSelect: () => setHistory(true) },
    { label: "导出 Markdown", onSelect: exportDraft }
  ];
  if (!isAbout) more.push({
    kind: "switch", label: "本文评论", checked: commentsEnabled, hint: settings.data && !settings.data.values.commentsEnabled ? "全站已关闭" : undefined,
    disabled: toggleComments.isPending, onChange: enabled => toggleComments.mutate(enabled)
  });
  if (publishedNow) more.push({ label: "复制公开链接", onSelect: () => { void navigator.clipboard?.writeText(new URL(publicHref, location.origin).href).then(() => toast.show({ message: "已复制公开链接" })); } });
  if (!isAbout) more.push({ kind: "separator" }, publishedNow
    ? { label: "撤回", tone: "danger", disabled: busy || composing, onSelect: () => void run("unpublish") }
    : { label: "移到回收站", tone: "danger", disabled: busy || composing, onSelect: () => void run("recycle") });

  return <PreviewLineBreaks.Provider value={lineBreaks}><section className="article-workspace" data-composing={composing || undefined} data-focus={focused} data-history={history || undefined} onCompositionStartCapture={() => composition(true)} onCompositionEndCapture={() => queueMicrotask(() => composition(false))}>
    <div className="editor-command-bar">
      <div className="editor-bar">
        <nav className="editor-breadcrumb" aria-label="写作位置"><Link href={listHref} className="lk-nav editor-back" aria-label="返回文章列表"><Icon name="back" /><span>文章</span></Link></nav>
        <span className="editor-crumb">
          <button type="button" className="lk-icon-button" aria-label={focused ? "退出专注模式" : "专注写作"} title={focused ? "退出专注模式（Esc）" : "专注写作（Ctrl / ⌘ + 反斜杠）"} aria-pressed={focused} onClick={() => setFocused(value => !value)}><Icon name="focus" /></button>
          {isAbout ? <span className="lk-status" data-status={article.status}>{article.status === "changed" ? "有未发布改动" : "固定页面"}</span>
            : <Link href={`/admin/posts?status=${article.status}`} className="lk-status" data-status={article.status} title={article.status === "published" ? "查看已发布文章" : statusLabels[article.status]}>
              {article.status === "published" ? "文章" : article.status === "changed" ? "有未发布改动" : statusLabels[article.status]}
            </Link>}
        </span>
        <div className="editor-modes" role="group" aria-label="编辑器视图">{modes.map((value, index) => <button key={value} className="editor-mode" data-mode-choice={value} aria-pressed={!history && mode === value} title={`${value === "edit" ? "编辑" : value === "split" ? "分栏" : "预览"} · Ctrl Alt ${index + 1}`} onClick={() => { setHistory(false); setMode(value); }}>{value === "edit" ? "编辑" : value === "split" ? "分栏" : "预览"}</button>)}</div>
        <div className="editor-actions">
          {focused && <button type="button" className="text-button quiet editor-focus-exit" aria-pressed="true" onClick={() => setFocused(false)}>退出专注</button>}
          <span className={saveProblem ? "save-status error" : primary.quiet && !saving ? "sr-only" : "save-status"}
            role="status" data-testid="save-status" title={savingLabel} data-state={hasUnsaved && saveState === "saved" ? "dirty" : saveState}>
            <Icon name={saveProblem ? "warning" : saving ? "clock" : "check"} />
            <span className="save-label">{savingLabel}</span>{savingLabel === "已保存" && <span className="sr-only">到 SQLite</span>}
          </span>
          {primary.quiet
            ? <button type="button" className="editor-published" disabled title="公开版就是当前草稿"><Icon name="check" />{primary.label}</button>
            : <button type="button" className="btn btn-primary" title={article.status === "changed" ? "有未发布的修改" : undefined}
            disabled={primary.disabled || busy || composing || saveState === "conflict"} onClick={() => void run("publish")}>{primary.label}</button>}
          <Menu label="文章操作" items={more} trigger={<button type="button" className="lk-icon-button editor-more-button" aria-label="更多操作" title="更多操作"><Icon name="more" /></button>} />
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
      : <div className="editor-body" data-mode={mode} data-line-breaks={lineBreaks} style={mode === "split" ? { gridTemplateColumns: `minmax(0, ${split}fr) 1px minmax(0, ${1 - split}fr)` } : undefined}>
        <section className="source-pane" aria-label="Markdown 编辑" ref={sourcePane}>
          {mode === "edit" && <EditorOutline markdown={draft.markdown} handle={editorHandle} scroller={sourcePane} />}
          <div className="source-column">
            {mode !== "preview" && heading}
            <MarkdownEditor value={draft.markdown} onChange={value => form.setValue("markdown", value, { shouldDirty: true })} onComposition={composition} onUploads={setUploads} onCursor={setCursorLine}
              focusRef={bodyFocus} handleRef={editorHandle} readOnly={busy || mergeOpen} />
          </div>
        </section>
        {mode === "split" && <Splitter value={split} onChange={(value, done) => {
          setSplit(value);
          if (done) persistPreference(EDITOR_SPLIT_KEY, EDITOR_SPLIT_COOKIE, String(value));
        }} />}
        <MarkdownPreview draft={draft} taxonomy={taxonomy} composing={composing} publishedAt={article.firstPublishedAt} enabled={mode !== "edit"}
          header={isAbout ? <h1 className="page-heading">关于</h1> : mode === "preview" ? heading : undefined} scrollRef={previewPane} currentLine={mode === "split" ? cursorLine : null} onLine={toLine} onRendered={() => { if (mode === "preview") showReveal("preview"); else follow.current(); }} />
      </div>}
    {mergeOpen && mergeBase.current && <ArticleMerge id={initial.id} baseRevisionId={mergeBase.current} localDraft={complete(form.getValues())} taxonomy={taxonomy} close={() => setMergeOpen(false)} saved={result => { adopt(result, true); setMergeOpen(false); setError(""); void queryClient.invalidateQueries({ queryKey: ["revisions", initial.id] }); }} />}
  </section></PreviewLineBreaks.Provider>;
}
