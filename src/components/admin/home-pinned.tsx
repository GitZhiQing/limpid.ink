"use client";

import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type Announcements, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { orderPinned, shownDate, type HomeOrder, type HomePinned, type PinnedOrder } from "@/lib/home";
import { FilterChips } from "./admin-page";

/* The pinned articles in the home settings, in the order the home page will show them. The order is by
   update, by first publication, or "自定义": then the rows can be dragged (or moved with Alt ↑ ↓) and the
   order is saved with the rest of the settings. */

const dateLabel = (value: string) => new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value)).replaceAll("/", ".");
const orders: { value: PinnedOrder; label: string }[] = [{ value: "updated", label: "更新时间" }, { value: "published", label: "发布时间" }, { value: "custom", label: "自定义" }];

export function HomePinned({ items, order, ids, rest, disabled, onOrder, onIds }: {
  items: HomePinned[]; order: PinnedOrder; ids: string[]; rest: HomeOrder; disabled: boolean;
  onOrder: (order: PinnedOrder) => void; onIds: (ids: string[]) => void;
}) {
  const shown = orderPinned(items, order, ids);
  const custom = order === "custom";
  const date = shownDate(order, rest) === "published" ? "publishedAt" : "updatedAt";
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const titleOf = (id: string | number | undefined) => shown.find(item => item.id === id)?.title || "无标题";
  const say: Announcements = {
    onDragStart: ({ active }) => `拿起了《${titleOf(active.id)}》。`,
    onDragOver: ({ active, over }) => over ? `《${titleOf(active.id)}》移到了《${titleOf(over.id)}》的位置。` : undefined,
    onDragEnd: ({ active, over }) => over ? `《${titleOf(active.id)}》放在了《${titleOf(over.id)}》的位置。` : `《${titleOf(active.id)}》放回原处。`,
    onDragCancel: ({ active }) => `取消拖动，《${titleOf(active.id)}》放回原处。`
  };
  // Switching to 自定义 starts from the order on screen, so nothing jumps.
  const choose = (next: PinnedOrder) => { if (next === "custom" && !custom) onIds(shown.map(item => item.id)); onOrder(next); };
  const move = (from: number, to: number) => { if (to >= 0 && to < shown.length && from !== to) onIds(arrayMove(shown.map(item => item.id), from, to)); };
  function dropped(event: DragEndEvent) {
    if (!event.over || event.active.id === event.over.id) return;
    const list = shown.map(item => item.id);
    move(list.indexOf(String(event.active.id)), list.indexOf(String(event.over.id)));
  }

  if (!items.length) return <p className="home-pinned-empty">还没有置顶文章。在文章的属性行里勾“首页置顶”，发布后会出现在这里。</p>;
  return <div className="home-pinned">
    <FilterChips<PinnedOrder> label="置顶文章排序" value={order} options={orders} onChange={value => { if (!disabled) choose(value); }} />
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={dropped} accessibility={{ announcements: say, screenReaderInstructions: { draggable: "按空格拿起，上下方向键移动，再按空格放下；也可以按 Alt 加上下方向键直接移动。" } }}>
      <SortableContext items={shown.map(item => item.id)} strategy={verticalListSortingStrategy} disabled={!custom || disabled}>
        <ol className="home-pinned-list" aria-label="置顶文章" data-custom={custom || undefined}>
          {shown.map((item, index) => <PinnedRow key={item.id} item={item} date={item[date]} custom={custom && !disabled}
            step={delta => { move(index, index + delta); requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-pinned="${item.id}"]`)?.focus()); }} />)}
        </ol>
      </SortableContext>
    </DndContext>
  </div>;
}

function PinnedRow({ item, date, custom, step }: { item: HomePinned; date: string; custom: boolean; step: (delta: number) => void }) {
  const sortable = useSortable({ id: item.id, disabled: !custom });
  const style = { transform: CSS.Translate.toString(sortable.transform), transition: sortable.transition };
  const title = item.title || "无标题";
  return <li ref={sortable.setNodeRef} style={style} className="home-pinned-row" data-dragging={sortable.isDragging || undefined}>
    {custom && <button type="button" className="home-pinned-handle" data-pinned={item.id} aria-label={`拖动《${title}》调整顺序`} title="拖动或 Alt+↑↓ 调整顺序"
      {...sortable.attributes} {...sortable.listeners}
      onKeyDown={event => {
        if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) { event.preventDefault(); step(event.key === "ArrowUp" ? -1 : 1); return; }
        sortable.listeners?.onKeyDown?.(event);
      }}><span aria-hidden="true">⋮⋮</span></button>}
    <time dateTime={date}>{dateLabel(date)}</time>
    <span className="home-pinned-title" data-untitled={!item.title || undefined}>{title}</span>
  </li>;
}
