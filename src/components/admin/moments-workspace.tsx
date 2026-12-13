"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useInfiniteQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { ApiError, apiRequest } from "@/lib/api-client";
import type { AdminMomentPage, MomentData, MomentVisibility } from "@/lib/management";
import type { ArticleData } from "@/lib/content";
import type { WithUndo } from "@/lib/undo";
import { pastedImages } from "@/lib/media-upload";
import { momentLabel } from "@/components/public/moment-entry";
import { MediaGallery } from "@/components/public/media-gallery";
import { useToast } from "./ui/toast";
import { Menu, Popover } from "./ui/popover";
import { overviewKey } from "./shell/sidebar";
import { MomentComposer, type ComposerValue } from "./moments/composer";

/* The moments page (plan 7.1) is the public timeline with a box on top: the same thin rule, hollow
   dots, mono times, 16px text and picture grids. Writing posts at once; hovering a moment shows
   "编辑" and ⋯; a double click on its text edits it in place. Everything can be undone from the toast.
   What is typed and not posted stays in this browser (that replaces drafts). */

export const momentsKey = ["admin-moments"] as const;
const LOCAL_KEY = "limpid:moment-draft";
const empty: ComposerValue = { text: "", images: [], visibility: "public" };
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

export function MomentsWorkspace({ initial, focusId }: { initial: AdminMomentPage; focusId: string | null }) {
  const client = useQueryClient();
  const toast = useToast();
  const router = useRouter();
  const [draft, setDraft] = useState<ComposerValue>(empty);
  const [posting, setPosting] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState("");
  const pastedRef = useRef<((files: File[]) => void) | null>(null);
  const restored = useRef(false);
  const query = useInfiniteQuery({
    queryKey: momentsKey, initialPageParam: "",
    queryFn: ({ pageParam }) => apiRequest<AdminMomentPage>(`/api/admin/moments?cursor=${encodeURIComponent(pageParam)}`),
    getNextPageParam: page => page.nextCursor ?? undefined,
    initialData: { pages: [initial], pageParams: [""] }, staleTime: 5_000
  });
  const items = useMemo(() => query.data.pages.flatMap(page => page.items), [query.data]);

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

  const refresh = async () => { await Promise.all([client.invalidateQueries({ queryKey: momentsKey }), client.invalidateQueries({ queryKey: overviewKey }), client.invalidateQueries({ queryKey: ["trash"] })]); };
  /** Put a moment into the cached timeline (or take it out), in time order. */
  function place(moment: MomentData) {
    client.setQueryData<Pages>(momentsKey, data => {
      if (!data) return data;
      const pages = data.pages.map(page => ({ ...page, items: page.items.filter(item => item.id !== moment.id) }));
      if (!moment.deletedAt) {
        const order = (item: MomentData) => `${item.postedAt} ${item.id}`;
        const key = order(moment);
        const page = pages.find(entry => entry.items.some(item => order(item) < key)) ?? pages.at(-1)!;
        const index = page.items.findIndex(item => order(item) < key);
        page.items.splice(index < 0 ? page.items.length : index, 0, moment);
      }
      return { ...data, pages };
    });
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
    <h1 id="moments-title" className="sr-only">小记</h1>
    <div className="lk-moments-column">
      <MomentComposer initial={draft} submitLabel="发出" busy={posting} autoFocus={!focusId} keepsText pastedRef={pastedRef} onSubmit={post}
        onChange={value => { keepLocal(value); if (error) setError(""); }} />
      {error && <p className="lk-composer-error" role="alert">{error}</p>}
      {items.length > 0 && <ol className="moment-feed lk-timeline">
        {items.map(moment => <TimelineItem key={moment.id} moment={moment} editing={editing === moment.id} setEditing={value => setEditing(value ? moment.id : null)}
          save={async value => { const ok = await change(moment, { text: value.text, images: value.images, visibility: value.visibility }, "已保存修改"); if (ok) setEditing(null); return ok; }}
          visibility={value => void change(moment, { visibility: value }, value === "private" ? "已设为仅自己可见" : "已设为公开")}
          time={value => void change(moment, { postedAt: value }, "已修改时间")}
          remove={() => void remove(moment)} expand={() => void expand(moment)} copy={() => void copyLink(moment)} />)}
      </ol>}
      {!items.length && <p className="lk-moments-empty">还没有小记。在上面写一句，Ctrl/⌘ Enter 发出。</p>}
      {query.hasNextPage && <p className="lk-moments-more"><button type="button" className="lk-link-button" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>{query.isFetchingNextPage ? "正在加载…" : "更早的小记"}</button></p>}
    </div>
  </section>;
}

const beijing = (value: string) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(value)).replace(" ", "T");

/** One moment on the timeline, or its in-place editor. */
function TimelineItem({ moment, editing, setEditing, save, visibility, time, remove, expand, copy }: {
  moment: MomentData; editing: boolean; setEditing: (value: boolean) => void;
  save: (value: ComposerValue) => Promise<boolean>;
  visibility: (value: MomentVisibility) => void; time: (value: string) => void;
  remove: () => void; expand: () => void; copy: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [dating, setDating] = useState(false);
  const [when, setWhen] = useState(beijing(moment.postedAt));
  const wantsTime = useRef(false);
  const label = momentLabel(moment.postedAt);
  const hidden = moment.visibility === "private";
  const value = useMemo<ComposerValue>(() => ({ text: moment.text, images: moment.images.map(({ mediaId, alt, caption, source }) => ({ mediaId, alt, caption, source })), visibility: moment.visibility }), [moment]);
  return <li className="moment lk-moment" id={`moment-${moment.id}`} tabIndex={-1} data-private={hidden || undefined} data-editing={editing || undefined} aria-label={`小记 ${label}${hidden ? "，仅自己可见" : ""}`}>
    <div className="lk-moment-head">
      <span className="moment-time"><time dateTime={moment.postedAt}>{label}</time>{hidden && <span className="lk-moment-private"> · 仅自己可见</span>}</span>
      {!editing && <span className="lk-moment-tools">
        <button type="button" className="lk-quiet-button" onClick={() => setEditing(true)}>编辑</button>
        <Popover open={dating} onOpenChange={open => { setDating(open); if (open) setWhen(beijing(moment.postedAt)); }} label="修改时间" align="end" trigger={<span className="lk-moment-time-anchor" aria-hidden="true" />}>
          <label className="lk-date-field"><span>时间轴上的时间（北京时间）</span>
            <input type="datetime-local" value={when} max={beijing(new Date().toISOString())} onChange={event => setWhen(event.target.value)} />
          </label>
          <p className="lk-pop-note"><button type="button" className="lk-link-button" disabled={!when} onClick={() => {
            const instant = new Date(`${when.length === 16 ? `${when}:00` : when}+08:00`);
            if (!Number.isNaN(instant.getTime())) time(instant.toISOString());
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
        ]} onCloseAutoFocus={event => { if (!wantsTime.current) return; wantsTime.current = false; event.preventDefault(); setWhen(beijing(moment.postedAt)); setDating(true); }}
          trigger={<button type="button" className="lk-icon-button" aria-label={`${label} 的小记的操作`}>⋯</button>} />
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
