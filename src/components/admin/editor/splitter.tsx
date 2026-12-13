"use client";

import { useState } from "react";

/** The share of the split view the source takes, kept per browser. */
export const SPLIT_KEY = "limpid:editor-split";
const MIN = 0.3, MAX = 0.7;
export const clampSplit = (value: number) => Math.min(MAX, Math.max(MIN, Number.isFinite(value) ? value : 0.5));

/** The line between source and preview. Drag it, use ← → (Home for the middle), or double-click it. */
export function Splitter({ value, onChange }: { value: number; onChange: (value: number, done: boolean) => void }) {
  const [dragging, setDragging] = useState(false);
  const at = (element: HTMLElement, x: number) => {
    const box = element.parentElement!.getBoundingClientRect();
    return clampSplit((x - box.left) / box.width);
  };
  return <div className="editor-splitter" role="separator" aria-orientation="vertical" aria-label="编辑和预览的宽度" tabIndex={0}
    aria-valuemin={MIN * 100} aria-valuemax={MAX * 100} aria-valuenow={Math.round(value * 100)} data-dragging={dragging || undefined}
    title="拖动调整宽度，双击恢复一半"
    onPointerDown={event => { if (event.button !== 0) return; event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); setDragging(true); }}
    onPointerMove={event => { if (dragging) onChange(at(event.currentTarget, event.clientX), false); }}
    onPointerUp={event => { if (!dragging) return; setDragging(false); onChange(at(event.currentTarget, event.clientX), true); }}
    onPointerCancel={() => setDragging(false)}
    onDoubleClick={() => onChange(0.5, true)}
    onKeyDown={event => {
      const step = event.key === "ArrowLeft" ? -0.05 : event.key === "ArrowRight" ? 0.05 : 0;
      if (step) { event.preventDefault(); onChange(clampSplit(value + step), true); }
      if (event.key === "Home") { event.preventDefault(); onChange(0.5, true); }
    }} />;
}
