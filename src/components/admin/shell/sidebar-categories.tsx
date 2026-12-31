"use client";

import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type Announcements, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { apiRequest } from "@/lib/api-client";
import type { WithUndo } from "@/lib/undo";
import { live, type Category, type TaxonomyOverview } from "@/lib/taxonomy";
import { slugFromTitle } from "@/lib/slug";
import { Icon } from "../../icon";
import { Menu } from "../ui/popover";
import { useToast } from "../ui/toast";
import { taxonomyKey, useCreateTerm, useTaxonomy } from "../editor/taxonomy-state";
import { TaxonomyLayout } from "../taxonomy/taxonomy-layout";
import { MergeDialog } from "../taxonomy/merge-dialog";
import { TaxonomyField } from "../taxonomy/taxonomy-field";

/** The category manager: an ordered list where names and addresses edit in place. */
export function CategoriesWorkspace({ initial }: { initial: TaxonomyOverview }) {
  const client = useQueryClient();
  const toast = useToast();
  const taxonomy = useTaxonomy(initial);
  const create = useCreateTerm();
  const categories = live(taxonomy.data?.categories ?? []);
  const [order, setOrder] = useState<string[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [mergeSource, setMergeSource] = useState<Category | null>(null);
  const [mergeBusy, setMergeBusy] = useState(false);
  const shown = order ? order.map(id => categories.find(item => item.id === id)).filter((item): item is Category => !!item) : categories;
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const refresh = async () => { await Promise.all([client.invalidateQueries({ queryKey: taxonomyKey }), client.invalidateQueries({ queryKey: ["overview"] }), client.invalidateQueries({ queryKey: ["admin-posts"] })]); };
  useEffect(() => { setOrder(null); }, [taxonomy.data]);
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
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-category="${id}"] .lk-drag-handle`)?.focus());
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
      return true;
    } catch (failure) { toast.show({ message: failure instanceof Error ? failure.message : "没能合并。", tone: "error" }); return false; }
  }
  async function remove(item: Category) {
    try {
      const result = await apiRequest<WithUndo<object>>(`/api/admin/taxonomy/${item.id}`, { method: "DELETE", body: JSON.stringify({ kind: "category" }) });
      await refresh();
      toast.show({ message: `已删除分类“${item.name}”`, undo: result.undo, after: refresh });
    } catch (failure) { toast.show({ message: failure instanceof Error ? failure.message : "没能删除。", tone: "error" }); }
  }

  return <TaxonomyLayout tab="categories" action={<button type="button" className="btn btn-primary" aria-label="新建分类" onClick={() => setAdding(true)}><Icon name="plus" /><span className="lk-action-label">新建分类</span></button>}>
    <div className="lk-taxonomy-panel" aria-label="分类目录">
      <p className="lk-taxonomy-hint">拖动或用 Alt ↑↓ 排序，点击名称或网址名直接修改。</p>
      <div className="lk-taxonomy-head lk-category-row" aria-hidden="true">
        <span /><span>名称</span><span>网址名</span><span className="lk-num">公开文章</span><span className="lk-num">在用</span><span />
      </div>
      {adding && <NewCategory close={() => setAdding(false)} create={async (name, slug) => {
        try { const made = await create("category", name, slug || undefined); await refresh(); if (made.existing) toast.show({ message: `已经有分类“${made.name}”` }); return true; }
        catch (failure) { toast.show({ message: failure instanceof Error ? failure.message : "没能新建。", tone: "error" }); return false; }
      }} />}
      <DndContext id="admin-categories" sensors={sensors} collisionDetection={closestCenter} onDragEnd={moved} accessibility={{ announcements: say, screenReaderInstructions: { draggable: "按 Alt 加上下方向键调整顺序。" } }}>
        <SortableContext items={shown.map(item => item.id)} strategy={verticalListSortingStrategy}>
          {shown.map(item => <SortableCategory key={item.id} item={item} canMerge={shown.length > 1}
            step={delta => step(item.id, delta)} change={values => change(item, values)} onMerge={() => setMergeSource(item)} onRemove={() => void remove(item)} />)}
        </SortableContext>
      </DndContext>
      {!shown.length && !adding && <p className="lk-taxonomy-empty">还没有分类。</p>}
    </div>
    <MergeDialog open={!!mergeSource} kind="category" sources={mergeSource ? [mergeSource] : []} targets={shown.filter(item => item.id !== mergeSource?.id)}
      busy={mergeBusy} onClose={() => setMergeSource(null)} onConfirm={async target => {
        if (!mergeSource) return;
        const into = shown.find(item => item.id === target.id);
        if (!into) return;
        setMergeBusy(true);
        const ok = await merge(mergeSource, into);
        setMergeBusy(false);
        if (ok) setMergeSource(null);
      }} />
  </TaxonomyLayout>;
}

function SortableCategory({ item, canMerge, step, change, onMerge, onRemove }: {
  item: Category; canMerge: boolean;
  step: (delta: number) => void; change: (values: { name?: string; slug?: string }) => Promise<boolean>;
  onMerge: () => void; onRemove: () => void;
}) {
  const sortable = useSortable({ id: item.id });
  const [renaming, setRenaming] = useState(false);
  const [slugging, setSlugging] = useState(false);
  const style = { transform: CSS.Transform.toString(sortable.transform), transition: sortable.transition };
  const used = item.references > 0 || item.count > 0 || item.publicCount > 0;
  return <div ref={sortable.setNodeRef} style={style} className="lk-taxonomy-row lk-category-row" data-category={item.id} data-dragging={sortable.isDragging || undefined}>
    <button type="button" className="lk-drag-handle" aria-label={`拖动《${item.name}》调整顺序`} title="拖动或 Alt+↑↓ 调整顺序"
      {...sortable.attributes} {...sortable.listeners}
      onKeyDown={event => {
        if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) { event.preventDefault(); step(event.key === "ArrowUp" ? -1 : 1); return; }
        sortable.listeners?.onKeyDown?.(event);
      }}><Icon name="drag" /></button>
    <div className="lk-cell-title">{renaming
      ? <TaxonomyField label="分类名称" initial={item.name} done={async value => { if (value && value !== item.name && !await change({ name: value })) return; setRenaming(false); }} />
      : <button type="button" className="lk-cell-edit" onClick={() => setRenaming(true)} title="点击改名">{item.name}</button>}</div>
    <div>{slugging
      ? <TaxonomyField label="分类网址名" mono initial={item.slug} done={async value => { if (value && value !== item.slug && !await change({ slug: value })) return; setSlugging(false); }} />
      : <button type="button" className="lk-cell-edit mono" disabled={item.publicCount > 0} title={item.publicCount > 0 ? "已有公开文章在用" : "点击修改网址名"} onClick={() => setSlugging(true)}>{item.slug}</button>}</div>
    <span className="lk-num">{item.publicCount}</span>
    <span className="lk-num">{item.count || (item.references ? "历史" : 0)}</span>
    <span className="lk-row-tools"><Menu label={`分类“${item.name}”`} align="end" items={[
      { label: "改名", onSelect: () => setRenaming(true) },
      { label: "改网址名", hint: item.publicCount ? "已固定" : undefined, disabled: item.publicCount > 0, onSelect: () => setSlugging(true) },
      { kind: "link", label: "查看文章", href: `/admin/posts?category=${encodeURIComponent(item.slug)}` },
      { kind: "separator" },
      { label: "合并到…", disabled: !canMerge, onSelect: onMerge },
      { kind: "separator" },
      { label: used ? `删除（${item.count || item.references} 篇在用）` : "删除", tone: "danger", disabled: used, onSelect: onRemove }
    ]} trigger={<button type="button" className="lk-icon-button" aria-label={`分类“${item.name}”的操作`}><Icon name="more" /></button>} /></span>
  </div>;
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
  return <form className="lk-taxonomy-new-category" onSubmit={event => { event.preventDefault(); void submit(); }}>
    <input autoFocus aria-label="新分类名称" placeholder="分类名称" value={name} maxLength={40} onChange={event => setName(event.target.value)}
      onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); close(); } }} onBlur={event => { if (!name.trim() && !event.currentTarget.form?.contains(event.relatedTarget as Node | null)) close(); }} />
    <input aria-label="新分类网址名" className="mono" placeholder="网址名" value={slug ?? slugFromTitle(name)} spellCheck={false} onChange={event => setSlug(event.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, "-"))}
      onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); close(); } }} />
    <div><button type="submit" className="lk-quiet-button" disabled={busy || !name.trim()}>创建</button><button type="button" className="lk-quiet-button" onClick={close}>取消</button></div>
  </form>;
}
