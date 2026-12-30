"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { usePosts } from "../posts/article-list";
import type { TaxonomyOverview } from "@/lib/taxonomy";
import { statusLabels } from "@/lib/admin-format";
import { Icon } from "../../icon";
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type Announcements, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { apiRequest } from "@/lib/api-client";
import type { WithUndo } from "@/lib/undo";
import { live, type Category } from "@/lib/taxonomy";
import { slugFromTitle } from "@/lib/slug";
import { Menu } from "../ui/popover";
import { useToast } from "../ui/toast";
import { taxonomyKey, useCreateTerm, useTaxonomy } from "../editor/taxonomy-state";
import { TaxonomyLayout } from "../taxonomy/taxonomy-layout";

/** A sortable directory beside the articles currently filed under the selected category. */
export function CategoriesWorkspace({ initial }: { initial: TaxonomyOverview }) {
  const client = useQueryClient();
  const toast = useToast();
  const taxonomy = useTaxonomy(initial);
  const create = useCreateTerm();
  const categories = live(taxonomy.data?.categories ?? []);
  const id = useSearchParams().get("item");
  const active = categories.find(item => item.id === id) ?? categories[0];
  const posts = usePosts();
  const entries = posts.data?.items.filter(post => post.category?.id === active?.id) ?? [];
  const [order, setOrder] = useState<string[] | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const shown = order ? order.map(id => categories.find(item => item.id === id)).filter((item): item is Category => !!item) : categories;
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const refresh = async () => { await Promise.all([client.invalidateQueries({ queryKey: taxonomyKey }), client.invalidateQueries({ queryKey: ["overview"] }), client.invalidateQueries({ queryKey: ["admin-posts"] })]); };
  useEffect(() => { setOrder(null); }, [taxonomy.data]);
  // Screen readers hear the drag in Chinese, like the rest of the page.
  const nameOf = (id: string | number | undefined) => shown.find(item => item.id === id)?.name ?? "分类";
  const say: Announcements = {
    onDragStart: ({ active }) => `拿起了“${nameOf(active.id)}”。`,
    onDragOver: ({ active, over }) => over ? `“${nameOf(active.id)}”移到了“${nameOf(over.id)}”的位置。` : undefined,
    onDragEnd: ({ active, over }) => over ? `“${nameOf(active.id)}”放在了“${nameOf(over.id)}”的位置。` : `“${nameOf(active.id)}”放回原处。`,
    onDragCancel: ({ active }) => `取消拖动，“${nameOf(active.id)}”放回原处。`
  };

  async function saveOrder(ids: string[]) {
    setOrder(ids);
    try {
      const result = await apiRequest<WithUndo<object>>("/api/admin/taxonomy", { method: "POST", body: JSON.stringify({ action: "order", ids }) });
      await refresh();
      toast.show({ message: "已调整分类顺序", undo: result.undo, after: refresh });
    } catch (failure) { setOrder(null); toast.show({ message: failure instanceof Error ? failure.message : "没能调整顺序。", tone: "error" }); }
  }
  function moved(event: DragEndEvent) {
    if (!event.over || event.active.id === event.over.id) return;
    const ids = shown.map(item => item.id);
    void saveOrder(arrayMove(ids, ids.indexOf(String(event.active.id)), ids.indexOf(String(event.over.id))));
  }
  function step(id: string, delta: number) {
    const ids = shown.map(item => item.id), index = ids.indexOf(id), next = index + delta;
    if (next < 0 || next >= ids.length) return;
    void saveOrder(arrayMove(ids, index, next));
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-category="${id}"] a`)?.focus());
  }
  async function change(item: Category, values: { name?: string; slug?: string }) {
    if (!item.version) { toast.show({ message: "还在读取分类，请稍后再试。" }); return false; }
    try {
      const result = await apiRequest<WithUndo<object>>(`/api/admin/taxonomy/${item.id}`, { method: "PATCH", body: JSON.stringify({ kind: "category", expectedVersion: item.version, ...values }) });
      await refresh();
      toast.show({ message: values.name ? `已改名为“${values.name}”` : "已修改网址名", undo: result.undo, after: refresh });
      return true;
    } catch (failure) { toast.show({ message: failure instanceof Error ? failure.message : "没能修改。", tone: "error" }); return false; }
  }
  async function merge(item: Category, into: Category) {
    try {
      const result = await apiRequest<WithUndo<object>>("/api/admin/taxonomy", { method: "POST", body: JSON.stringify({ action: "merge", kind: "category", ids: [item.id], into: into.id }) });
      await refresh();
      toast.show({ message: `已把“${item.name}”合并到“${into.name}”`, undo: result.undo, after: refresh });
    } catch (failure) { toast.show({ message: failure instanceof Error ? failure.message : "没能合并。", tone: "error" }); }
  }
  async function remove(item: Category) {
    try {
      const result = await apiRequest<WithUndo<object>>(`/api/admin/taxonomy/${item.id}`, { method: "DELETE", body: JSON.stringify({ kind: "category" }) });
      await refresh();
      toast.show({ message: `已删除分类“${item.name}”`, undo: result.undo, after: refresh });
    } catch (failure) { toast.show({ message: failure instanceof Error ? failure.message : "没能删除。", tone: "error" }); }
  }

  return <TaxonomyLayout tab="categories" action={<button type="button" className="btn btn-primary" aria-label="新建分类" onClick={() => setAdding(true)}><Icon name="plus" /><span className="lk-action-label">新建分类</span></button>}>
    <div className="lk-directory-grid"><div className="lk-directory-list" role="group" aria-label="分类目录">
    <p className="lk-pop-note">拖动排序，双击改名</p>
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={moved} accessibility={{ announcements: say, screenReaderInstructions: { draggable: "按 Alt 加上下方向键调整顺序。" } }}>
      <SortableContext items={shown.map(item => item.id)} strategy={verticalListSortingStrategy}>
        {shown.map(item => <SortableCategory key={item.id} item={item} count={item.count} current={active?.id === item.id} others={shown.filter(other => other.id !== item.id)}
          renaming={renaming === item.id} setRenaming={value => setRenaming(value ? item.id : null)}
          step={delta => step(item.id, delta)} change={values => change(item, values)} merge={into => merge(item, into)} remove={() => remove(item)} />)}
      </SortableContext>
    </DndContext>
    {adding && <NewCategory close={() => setAdding(false)} create={async (name, slug) => {
      try { const made = await create("category", name, slug || undefined); await refresh(); if (made.existing) toast.show({ message: `已经有分类“${made.name}”` }); return true; }
      catch (failure) { toast.show({ message: failure instanceof Error ? failure.message : "没能新建。", tone: "error" }); return false; }
    }} />}
    {!shown.length && !adding && <p className="lk-side-empty">还没有分类</p>}
    </div>
    <div className="lk-directory-preview">
      {active ? <>
        <h2><Icon name="categories" />{active.name}</h2>
        <p>{entries.length} 篇在用 · {active.publicCount} 篇公开</p>
        <Link className="lk-nav" href={`/admin/posts?category=${encodeURIComponent(active.slug)}`}>在文章页筛选<Icon name="next" /></Link>
        {posts.isPending ? <p role="status">正在读取…</p> : posts.error ? <p role="alert">{posts.error.message}</p> : !entries.length ? <p>还没有文章归入这个分类。</p> : null}
        {entries.map(post => <Link key={post.id} className="lk-directory-post" href={`/admin/posts/${post.id}?category=${encodeURIComponent(active.slug)}`}>
          <span>{post.title || post.excerpt.slice(0, 30) || "未命名草稿"}</span><small className="lk-status" data-status={post.status}>{statusLabels[post.status]}</small>
        </Link>)}
      </> : <p>新建分类后，可以在这里查看归入其中的文章。</p>}
    </div></div>
  </TaxonomyLayout>;
}

function SortableCategory({ item, count, current, others, renaming, setRenaming, step, change, merge, remove }: {
  item: Category; count: number; current: boolean; others: Category[]; renaming: boolean; setRenaming: (value: boolean) => void;
  step: (delta: number) => void; change: (values: { name?: string; slug?: string }) => Promise<boolean>; merge: (into: Category) => void; remove: () => void;
}) {
  const sortable = useSortable({ id: item.id });
  const [editingSlug, setEditingSlug] = useState(false);
  const style = { transform: CSS.Transform.toString(sortable.transform), transition: sortable.transition };
  const used = item.references > 0 || item.count > 0 || item.publicCount > 0;
  if (renaming) return <div ref={sortable.setNodeRef} style={style} className="lk-side-edit"><InlineField label="分类名称" initial={item.name} done={async value => { if (value && value !== item.name && !await change({ name: value })) return; setRenaming(false); }} /></div>;
  if (editingSlug) return <div ref={sortable.setNodeRef} style={style} className="lk-side-edit"><InlineField label="分类网址名" mono initial={item.slug} done={async value => { if (value && value !== item.slug && !await change({ slug: value })) return; setEditingSlug(false); }} /></div>;
  return <div ref={sortable.setNodeRef} style={style} className="lk-side-row" data-category={item.id} data-dragging={sortable.isDragging || undefined}>
    <Link href={`/admin/categories?item=${encodeURIComponent(item.id)}`} replace scroll={false} className="lk-side-link lk-side-sub" aria-current={current ? "page" : undefined}
      {...sortable.listeners}
      onDoubleClick={event => { event.preventDefault(); setRenaming(true); }}
      onKeyDown={event => {
        if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) { event.preventDefault(); step(event.key === "ArrowUp" ? -1 : 1); return; }
        if (event.key === "F2") { event.preventDefault(); setRenaming(true); }
      }}
      title="拖动或 Alt+↑↓ 排序，双击改名">
      {item.name}<span className="lk-side-count">{count}</span>
    </Link>
    <Menu label={`分类“${item.name}”`} align="start" items={[
      { label: "改名", hint: "F2", onSelect: () => setRenaming(true) },
      { label: "改网址名", hint: item.publicCount ? "已固定" : undefined, disabled: item.publicCount > 0, onSelect: () => setEditingSlug(true) },
      { kind: "separator" },
      ...(others.length ? [{ kind: "label" as const, label: "合并到…" }, ...others.map(other => ({ label: other.name, onSelect: () => merge(other) }))] : []),
      { kind: "separator" },
      { label: used ? `删除（${item.count || item.references} 篇在用）` : "删除", tone: "danger", disabled: used, onSelect: remove }
    ]} trigger={<button type="button" className="lk-side-more" aria-label={`分类“${item.name}”的操作`}><Icon name="more" /></button>} />
  </div>;
}

/** A field in the sidebar's row: Enter keeps it, Esc or leaving with nothing changed puts it back. */
function InlineField({ label, initial, mono, done }: { label: string; initial: string; mono?: boolean; done: (value: string) => void | Promise<void> }) {
  const [value, setValue] = useState(initial);
  const field = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  useEffect(() => { field.current?.select(); }, []);
  const finish = (next: string) => { if (finished.current) return; finished.current = true; void Promise.resolve(done(next.trim())).finally(() => { finished.current = false; }); };
  return <input ref={field} aria-label={label} className={mono ? "mono" : undefined} value={value} maxLength={mono ? 100 : 40} spellCheck={false}
    onChange={event => setValue(mono ? event.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, "-") : event.target.value)}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      if (event.key === "Enter") { event.preventDefault(); finish(value); }
      if (event.key === "Escape") { event.preventDefault(); finish(""); }
    }}
    onBlur={() => finish(value === initial ? "" : value)} />;
}

function NewCategory({ close, create }: { close: () => void; create: (name: string, slug: string) => Promise<boolean> }) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit() {
    if (!name.trim() || busy) return;
    setBusy(true);
    if (await create(name.trim(), slug ?? "")) { close(); return; }
    setBusy(false);
  }
  return <form className="lk-side-new-category" onSubmit={event => { event.preventDefault(); void submit(); }}>
    <input autoFocus aria-label="新分类名称" placeholder="分类名称" value={name} maxLength={40} onChange={event => setName(event.target.value)}
      onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); close(); } }} onBlur={event => { if (!name.trim() && !event.currentTarget.form?.contains(event.relatedTarget as Node | null)) close(); }} />
    <input aria-label="新分类网址名" className="mono" placeholder="网址名" value={slug ?? slugFromTitle(name)} spellCheck={false} onChange={event => setSlug(event.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, "-"))}
      onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); close(); } }} />
    <div><button type="submit" className="lk-quiet-button" disabled={busy || !name.trim()}>创建</button><button type="button" className="lk-quiet-button" onClick={close}>取消</button></div>
  </form>;
}

