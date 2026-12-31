"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useInfiniteQuery, useQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { ApiError, apiRequest } from "@/lib/api-client";
import type { AdminMomentPage, MomentData, MomentFilter, MomentSummary, MomentVisibility } from "@/lib/management";
import type { ArticleData } from "@/lib/content";
import type { WithUndo } from "@/lib/undo";
import { pastedImages } from "@/lib/media-upload";
import { dateTimeInput, fullDateTime, parseDateTimeInput } from "@/lib/date-format";
import { MediaGallery } from "@/components/public/media-gallery";
import { useToast } from "./ui/toast";
import { PageHeading } from "./admin-page";
import { Menu, Popover } from "./ui/popover";
import { Icon } from "../icon";
import { overviewKey } from "./shell/new-article";
import { MomentComposer, type ComposerValue } from "./moments/composer";

/* The moments page is the public timeline with a box on top: the same thin rule, hollow
   dots, mono times, 16px text and picture grids. Writing posts at once; hovering a moment shows
   "编辑" and ⋯; a double click on its text edits it in place. Everything can be undone from the toast.
   What is typed and not posted stays in this browser (that replaces drafts). */

const momentsKey = ["admin-moments"] as const;
const summaryKey = ["admin-moments-summary"] as const;
const LOCAL_KEY = "limpid:moment-draft";
const empty: ComposerValue = { text: "", images: [], visibility: "public" };
const filters = [["all", "全部"], ["private", "仅自己可见"], ["images", "有图"]] as const;
type Pages = InfiniteData<AdminMomentPage, string>;
type Patch = Partial<{ text: string; images: ComposerValue["images"]; visibility: MomentVisibility; postedAt: string }>;

function readLocal(): ComposerValue | null {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<ComposerValue>;
    if (typeof value.text !== "string" || !Array.isArray(value.images)) return null;
    return { text: value.text, images: value.images, visibility: value.visibility === "private" ? "private" : "public" };
  } catch { return null; }
}

export function MomentsWorkspace({ initial, summary, focusId }: { initial: AdminMomentPage; summary: MomentSummary; focusId: string | null }) {
  const client = useQueryClient();
  const toast = useToast();
  const router = useRouter();
  const [draft, setDraft] = useState<ComposerValue>(empty);
  const [posting, setPosting] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<MomentFilter>("all");
  const pastedRef = useRef<((files: File[]) => void) | null>(null);
  const restored = useRef(false);
  // The unfiltered timeline comes from the server with the page; a filter asks the server for its own pages.
  const key = [...momentsKey, filter] as const;
  const query = useInfiniteQuery({
    queryKey: key, initialPageParam: "",
    queryFn: ({ pageParam }) => apiRequest<AdminMomentPage>(`/api/admin/moments?cursor=${encodeURIComponent(pageParam)}&filter=${filter}`),
    getNextPageParam: page => page.nextCursor ?? undefined,
    initialData: filter === "all" ? { pages: [initial], pageParams: [""] } : undefined, staleTime: 5_000
  });
  const pages = query.data?.pages ?? [];
  const items = useMemo(() => pages.flatMap(page => page.items), [pages]);
  const counts = useQuery({
    queryKey: [...summaryKey, filter],
    queryFn: () => apiRequest<MomentSummary>(`/api/admin/moments/summary?filter=${filter}`),
    initialData: filter === "all" ? summary : undefined, staleTime: 5_000
  });

  // What was typed last time, back in the box.
  useEffect(() => {
    const kept = readLocal();
    if (kept && (kept.text.trim() || kept.images.length)) setDraft(kept);
    restored.current = true;
  }, []);
  function keepLocal(value: ComposerValue) {
    if (!restored.current) return;
    try {
      if (value.text.trim() || value.images.length) localStorage.setItem(LOCAL_KEY, JSON.stringify(value));
      else localStorage.removeItem(LOCAL_KEY);
    } catch { /* storage full or off: the box still holds it */ }
  }
  // An image pasted anywhere on the page (outside a field) goes into the box.
  useEffect(() => {
    const paste = (event: ClipboardEvent) => {
      if ((event.target as Element | null)?.closest("input, textarea, [contenteditable=true], [role=dialog]")) return;
      const files = pastedImages(event.clipboardData);
      if (!files.length || !pastedRef.current) return;
      event.preventDefault(); pastedRef.current(files);
    };
    document.addEventListener("paste", paste);
    return () => document.removeEventListener("paste", paste);
  }, []);
  // A link to one moment (search, media references, the recycle bin) scrolls to it.
  useEffect(() => {
    if (!focusId) return;
    const target = document.getElementById(`moment-${focusId}`);
    if (!target) return;
    target.scrollIntoView({ block: "center" });
    target.focus({ preventScroll: true });
    target.dataset.flash = "";
    const timer = window.setTimeout(() => { delete target.dataset.flash; }, 1600);
    return () => window.clearTimeout(timer);
  }, [focusId]);

  const refresh = async () => { await Promise.all([client.invalidateQueries({ queryKey: momentsKey }), client.invalidateQueries({ queryKey: summaryKey }), client.invalidateQueries({ queryKey: overviewKey }), client.invalidateQueries({ queryKey: ["trash"] })]); };
  /** Put a moment into the cached timeline (or take it out), in time order. A filter only takes what it keeps. */
  function place(moment: MomentData) {
    const keeps = filter === "all" || (filter === "private" && moment.visibility === "private") || (filter === "images" && moment.images.length > 0);
    client.setQueryData<Pages>(key, data => {
      if (!data) return data;
      const pages = data.pages.map(page => ({ ...page, items: page.items.filter(item => item.id !== moment.id) }));
      if (!moment.deletedAt && keeps) {
        const order = (item: MomentData) => `${item.postedAt} ${item.id}`;
        const at = order(moment);
        const page = pages.find(entry => entry.items.some(item => order(item) < at)) ?? pages.at(-1)!;
        const index = page.items.findIndex(item => order(item) < at);
        page.items.splice(index < 0 ? page.items.length : index, 0, moment);
      }
      return { ...data, pages };
    });
    void client.invalidateQueries({ queryKey: summaryKey });
    void client.invalidateQueries({ queryKey: overviewKey });
  }
  function failed(failure: unknown, fallback: string) {
    if (failure instanceof ApiError && failure.status === 409) void refresh();
    toast.show({ message: failure instanceof Error ? failure.message : fallback, tone: "error" });
  }

  async function post(value: ComposerValue) {
    setPosting(true); setError("");
    try {
      const created = await apiRequest<WithUndo<MomentData>>("/api/admin/moments", { method: "POST", body: JSON.stringify({ id: crypto.randomUUID(), ...value }) });
      place(created);
      setDraft({ ...empty, visibility: value.visibility });
      try { localStorage.removeItem(LOCAL_KEY); } catch { /* nothing kept */ }
      toast.show({ message: value.visibility === "private" ? "已发出（仅自己可见）" : "已发出", undo: created.undo, after: refresh });
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "没能发出。文字还在输入框里。");
      return false;
    } finally { setPosting(false); }
  }
  async function change(moment: MomentData, patch: Patch, message: string) {
    try {
      const result = await apiRequest<WithUndo<MomentData>>(`/api/admin/moments/${moment.id}`, { method: "PATCH", body: JSON.stringify({ expectedVersion: moment.version, ...patch }) });
      place(result);
      if (result.undo) toast.show({ message, undo: result.undo, after: refresh });
      return true;
    } catch (failure) { failed(failure, "没能保存。"); return false; }
  }
  async function remove(moment: MomentData) {
    try {
      const result = await apiRequest<WithUndo<MomentData>>(`/api/admin/moments/${moment.id}`, { method: "DELETE", body: JSON.stringify({ expectedVersion: moment.version }) });
      place(result);
      void client.invalidateQueries({ queryKey: ["trash"] });
      toast.show({ message: "已移到回收站", undo: result.undo, after: refresh });
    } catch (failure) { failed(failure, "没能删除。"); }
  }
  async function expand(moment: MomentData) {
    try {
      const article = await apiRequest<ArticleData>(`/api/admin/moments/${moment.id}/article`, { method: "POST", body: "{}" });
      void client.invalidateQueries({ queryKey: ["admin-posts"] }); void client.invalidateQueries({ queryKey: overviewKey });
      toast.show({ message: "已用这条小记新建文章草稿" });
      router.push(`/admin/posts/${article.id}`);
    } catch (failure) { failed(failure, "没能新建文章。"); }
  }
  async function copyLink(moment: MomentData) {
    const url = new URL(`/moments/${moment.id}`, location.origin).href;
    try { await navigator.clipboard.writeText(url); toast.show({ message: moment.visibility === "private" ? "已复制链接（这条仅自己可见，别人打不开）" : "已复制链接" }); }
    catch { toast.show({ message: url }); }
  }

  return <section className="lk-page lk-moments" aria-labelledby="moments-title">
    <PageHeading title="小记" id="moments-title" summary={counts.data ? `共 ${counts.data.total} 条${filter === "all" ? "" : ` · 当前筛选 ${counts.data.matched} 条`}` : "正在统计…"} />
    <div className="lk-moments-layout">
      <div className="lk-moments-column">
        <MomentComposer initial={draft} submitLabel="发出" busy={posting} autoFocus={!focusId} keepsText pastedRef={pastedRef} onSubmit={post}
          onChange={value => { keepLocal(value); if (error) setError(""); }} />
        {error && <p className="lk-composer-error" role="alert">{error}</p>}
        {query.isPending && <p className="lk-moments-empty">正在加载…</p>}
        {query.error && <p className="lk-inline-error" role="alert">{query.error instanceof Error ? query.error.message : "没能加载小记。"}<button type="button" className="lk-quiet-button" disabled={query.isFetching} onClick={() => void query.refetch()}>{query.isFetching ? "重试中…" : "重试"}</button></p>}
        {!query.isPending && items.length > 0 && <ol className="moment-feed lk-timeline">
          {items.map(moment => <TimelineItem key={moment.id} moment={moment} editing={editing === moment.id} setEditing={value => setEditing(value ? moment.id : null)}
            save={async value => { const ok = await change(moment, { text: value.text, images: value.images, visibility: value.visibility }, "已保存修改"); if (ok) setEditing(null); return ok; }}
            visibility={value => void change(moment, { visibility: value }, value === "private" ? "已设为仅自己可见" : "已设为公开")}
            time={value => void change(moment, { postedAt: value }, "已修改时间")}
            remove={() => void remove(moment)} expand={() => void expand(moment)} copy={() => void copyLink(moment)} />)}
        </ol>}
        {!query.isPending && !query.error && !items.length && <p className="lk-moments-empty">{filter === "all" ? "还没有小记。在上面写一句，Ctrl/⌘ Enter 发出。" : "没有符合筛选的小记。"}</p>}
        {query.hasNextPage && <p className="lk-moments-more"><button type="button" className="lk-link-button" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>{query.isFetchingNextPage ? "正在加载…" : "更早的小记"}</button></p>}
      </div>
      <aside className="lk-moments-info" aria-label="小记信息">
        <section>
          <h2 className="lk-moments-label">统计</h2>
          <dl className="lk-moments-stats">
            <div><dt>全部</dt><dd>{counts.data?.total ?? "–"}</dd></div>
            <div><dt>公开</dt><dd>{counts.data?.public ?? "–"}</dd></div>
            <div><dt>仅自己可见</dt><dd>{counts.data?.private ?? "–"}</dd></div>
            <div><dt>本月</dt><dd>{counts.data?.month ?? "–"}</dd></div>
          </dl>
        </section>
        <section>
          <h2 className="lk-moments-label">筛选</h2>
          <div className="lk-moments-filters" role="group" aria-label="筛选小记">
            {filters.map(([value, label]) => <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>)}
          </div>
        </section>
        <section className="lk-moments-hints">
          <h2 className="lk-moments-label">快捷键</h2>
          <p><kbd>Ctrl</kbd> + <kbd>Enter</kbd> 发出</p>
          <p>双击正文编辑，<kbd>Esc</kbd> 放弃</p>
        </section>
      </aside>
    </div>
  </section>;
}

/** One moment on the timeline, or its in-place editor. */
function TimelineItem({ moment, editing, setEditing, save, visibility, time, remove, expand, copy }: {
  moment: MomentData; editing: boolean; setEditing: (value: boolean) => void;
  save: (value: ComposerValue) => Promise<boolean>;
  visibility: (value: MomentVisibility) => void; time: (value: string) => void;
  remove: () => void; expand: () => void; copy: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [dating, setDating] = useState(false);
  const [when, setWhen] = useState(dateTimeInput(moment.postedAt));
  const wantsTime = useRef(false);
  const label = fullDateTime(moment.postedAt);
  const hidden = moment.visibility === "private";
  const value = useMemo<ComposerValue>(() => ({ text: moment.text, images: moment.images.map(({ mediaId, alt, caption, source }) => ({ mediaId, alt, caption, source })), visibility: moment.visibility }), [moment]);
  return <li className="moment lk-moment" id={`moment-${moment.id}`} tabIndex={-1} data-private={hidden || undefined} data-editing={editing || undefined} aria-label={`小记 ${label}${hidden ? "，仅自己可见" : ""}`}>
    <div className="lk-moment-head">
      <span className="moment-time"><time dateTime={moment.postedAt}>{label}</time>{hidden && <span className="lk-moment-private"> · 仅自己可见</span>}</span>
      {!editing && <span className="lk-moment-tools">
        <button type="button" className="lk-quiet-button" onClick={() => setEditing(true)}>编辑</button>
        <Popover open={dating} onOpenChange={open => { setDating(open); if (open) setWhen(dateTimeInput(moment.postedAt)); }} label="修改时间" align="end" trigger={<span className="lk-moment-time-anchor" aria-hidden="true" />}>
          <label className="lk-date-field"><span>时间轴上的时间（北京时间）</span>
            <input type="datetime-local" value={when} max={dateTimeInput(new Date())} onChange={event => setWhen(event.target.value)} />
          </label>
          <p className="lk-pop-note"><button type="button" className="lk-link-button" disabled={!when} onClick={() => {
            const instant = parseDateTimeInput(when);
            if (instant) time(instant);
            setDating(false);
          }}>改为这个时间</button></p>
        </Popover>
        <Menu label={`${label} 的小记`} items={[
          hidden ? { label: "设为公开", onSelect: () => visibility("public") } : { label: "设为仅自己可见", onSelect: () => visibility("private") },
          { label: "修改时间…", hint: "补记用", onSelect: () => { wantsTime.current = true; } },
          { label: "展开成文章", onSelect: expand },
          { label: "复制链接", onSelect: copy },
          { kind: "separator" },
          { label: "删除", tone: "danger", onSelect: remove }
        ]} onCloseAutoFocus={event => { if (!wantsTime.current) return; wantsTime.current = false; event.preventDefault(); setWhen(dateTimeInput(moment.postedAt)); setDating(true); }}
          trigger={<button type="button" className="lk-icon-button" aria-label={`${label} 的小记的操作`}><Icon name="more" /></button>} />
      </span>}
    </div>
    {editing
      ? <MomentComposer initial={value} submitLabel="保存" busy={saving} autoFocus placeholder="写点什么，或放一张图片"
          onCancel={() => setEditing(false)}
          onSubmit={async next => { setSaving(true); try { return await save(next); } finally { setSaving(false); } }} />
      : <div className="lk-moment-body" onDoubleClick={event => { if (!(event.target as Element).closest("button, a")) { window.getSelection()?.removeAllRanges(); setEditing(true); } }}>
        {moment.text && <p>{moment.text}</p>}
        <MediaGallery images={moment.images} />
      </div>}
  </li>;
}
