"use client";

import { useEffect, useRef, useState } from "react";
import { EditorSelection, Transaction, type Text } from "@codemirror/state";
import { isolateHistory } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";
import { blockSnippets, linePrefixes, slashMatches, type BlockKind } from "@/lib/editor-blocks";
import { writingBlocks, reorderBlocks } from "@/lib/writing-blocks";
import { Icon } from "../../icon";
import { Popover } from "../ui/popover";

function apply(view: EditorView, from: number, to: number, insert: string, anchor: number, head = anchor) {
  if (view.state.readOnly || view.composing) return false;
  view.dispatch({ changes: { from, to, insert }, selection: EditorSelection.range(anchor, head),
    annotations: [Transaction.userEvent.of("input.block"), isolateHistory.of("full")], scrollIntoView: true });
  requestAnimationFrame(() => { if (view.dom.isConnected) view.focus(); });
  return true;
}

export function moveBlock(view: EditorView, direction: -1 | 1, pos = view.state.selection.main.head, destination?: number) {
  if (view.composing || view.state.readOnly || view.dom.querySelector(".cm-image-upload")) return false;
  const blocks = writingBlocks(view.state);
  const index = blocks.findIndex(b => b.from <= pos && b.to >= pos);
  const target = destination === undefined ? index + direction : blocks.findIndex(b => b.from <= destination && b.to >= destination);
  const change = reorderBlocks(view.state, blocks, index, target);
  if (!change) return true;
  return apply(view, change.from, change.to, change.insert, change.anchor + pos - blocks[index].from);
}

type Target = { pos: number; top: number; doc: Text };
const findBlock = (view: EditorView, pos: number) => writingBlocks(view.state).find(b => b.from <= pos && b.to >= pos);
const kindOptions = slashMatches("");

/** One pair of handles for the entire surface. The controls live outside contenteditable so they
 * cannot leak into copied Markdown, interfere with composition or shift the caret between lines. */
export function BlockTools({ view, insertImage }: { view: EditorView; insertImage: (at: number) => void }) {
  const [target, setTarget] = useState<Target | null>(null);
  const [menu, setMenu] = useState<"add" | "manage" | null>(null);
  const drag = useRef<Target | null>(null);
  const [guide, setGuide] = useState<number | null>(null);
  const container = view.dom.closest<HTMLElement>(".markdown-surface");
  const currentDoc = view.state.doc;
  useEffect(() => { setTarget(null); setMenu(null); }, [currentDoc]);
  useEffect(() => {
    if (!container) return;
    const locate = (event: MouseEvent): Target | null => {
      const el = (event.target as Element).closest<HTMLElement>(".cm-line");
      if (!el || !view.contentDOM.contains(el)) return null;
      return { pos: view.posAtDOM(el), doc: view.state.doc, top: el.getBoundingClientRect().top - container.getBoundingClientRect().top };
    };
    const hover = (event: MouseEvent) => {
      if (menu || drag.current || event.buttons || view.composing || (event.target as Element).closest(".lk-block-tools")) return;
      const next = locate(event);
      setTarget(old => old?.pos === next?.pos && old?.doc === next?.doc && old?.top === next?.top ? old : next);
    };
    const leave = () => { if (!menu && !drag.current) setTarget(null); };
    const end = () => { drag.current = null; setGuide(null); setTarget(null); };
    const drop = (event: DragEvent) => {
      const source = drag.current;
      if (!source) return;
      event.preventDefault(); event.stopPropagation();
      const dest = locate(event);
      if (event.type === "dragover") {
        const line = (event.target as Element).closest(".cm-line");
        setGuide(dest && line ? dest.top + (dest.pos > source.pos ? line.getBoundingClientRect().height : 0) : null);
        return;
      }
      if (dest && view.state.doc === source.doc) moveBlock(view, 1, source.pos, dest.pos);
      end();
    };
    container.addEventListener("mousemove", hover);
    container.addEventListener("mouseleave", leave);
    container.addEventListener("keydown", leave);
    container.addEventListener("dragover", drop, true);
    container.addEventListener("drop", drop, true);
    document.addEventListener("dragend", end);
    return () => {
      container.removeEventListener("mousemove", hover); container.removeEventListener("mouseleave", leave);
      container.removeEventListener("keydown", leave); container.removeEventListener("dragover", drop, true);
      container.removeEventListener("drop", drop, true); document.removeEventListener("dragend", end);
    };
  }, [container, view, menu]);
  if (!target || target.doc !== view.state.doc) return null;
  const { pos } = target;
  const block = menu ? findBlock(view, pos) : undefined;
  const line = view.state.doc.lineAt(pos);
  const text = block ? view.state.sliceDoc(block.from, block.to) : "";
  function add(kind: BlockKind | "paragraph") {
    setMenu(null);
    if (target?.doc !== view.state.doc) return;
    const at = block?.to ?? line.to;
    if (kind === "image") { requestAnimationFrame(() => insertImage(at)); return; }
    const snippet = kind === "paragraph" ? undefined : blockSnippets[kind];
    const value = kind === "paragraph" ? "" : snippet?.text ?? linePrefixes[kind] ?? "";
    const prefix = block ? "\n\n" : line.from > 0 && view.state.sliceDoc(Math.max(0, line.from - 2), line.from) !== "\n\n" ? "\n" : "";
    const suffix = at < view.state.doc.length && view.state.sliceDoc(at, at + 2) !== "\n\n" ? "\n" : "";
    const base = at + prefix.length;
    apply(view, at, at, prefix + value + suffix, base + (snippet?.caret ?? value.length), base + (snippet?.select ?? snippet?.caret ?? value.length));
  }
  function transform(prefix: string) {
    if (!block || target?.doc !== view.state.doc) return;
    const body = text.replace(/^(?:#{1,6}\s+|>\s*|(?:[-+*]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)/, "");
    apply(view, block.from, block.to, prefix + body, block.from + prefix.length + body.length);
  }
  const pick = (label: string, action: () => void, hint?: string) => <button key={label} type="button" className="lk-menu-item" onClick={() => {
    setMenu(null); if (target.doc === view.state.doc) action();
  }}>{label}{hint && <span className="lk-menu-hint">{hint}</span>}</button>;
  return <>
    {guide !== null && <div className="lk-block-guide" style={{ top: guide }} />}
    <div className="lk-block-tools" style={{ top: target.top }}>
      <Popover label="插入内容" open={menu === "add"} onOpenChange={open => setMenu(open ? "add" : null)}
        trigger={<button type="button" title="在下方插入" aria-label="在下方插入"><Icon name="plus" /></button>}>
        {pick("正文段落", () => add("paragraph"))}
        {kindOptions.map(item => pick(item.label, () => add(item.kind), item.hint))}
      </Popover>
      <Popover label="段落操作" open={menu === "manage"} onOpenChange={open => setMenu(open ? "manage" : null)}
        trigger={<button type="button" draggable title="拖动排序，点击管理段落" aria-label="段落操作" onDragStart={event => {
          if (target.doc !== view.state.doc || !findBlock(view, pos)) { event.preventDefault(); return; }
          drag.current = target; event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("application/x-limpid-block", String(pos));
        }}><svg width="14" height="18" viewBox="0 0 14 18" aria-hidden="true">{[4, 10].flatMap(x => [4, 9, 14].map(y => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.35" fill="currentColor" />))}</svg></button>}>
        {block ? <>
          {block.simple && <><div className="lk-menu-label">转换为</div>{pick("正文", () => transform(""))}
            {kindOptions.filter(t => linePrefixes[t.kind]).map(t => pick(t.label, () => transform(linePrefixes[t.kind]!), t.hint))}<div className="lk-menu-separator" /></>}
          {pick("上移段落", () => moveBlock(view, -1, pos), "Alt ↑")}
          {pick("下移段落", () => moveBlock(view, 1, pos), "Alt ↓")}
          {pick("创建副本", () => apply(view, block.to, block.to, "\n\n" + text, block.to + 2))}
          {pick("删除段落", () => {
            const trailing = view.state.sliceDoc(block.to, block.to + 2).match(/^\n{1,2}/)?.[0].length ?? 0;
            apply(view, block.from, block.to + trailing, "", block.from);
          })}
        </> : <p className="lk-pop-note">空行可用左侧加号插入内容。</p>}
      </Popover>
    </div>
  </>;
}
