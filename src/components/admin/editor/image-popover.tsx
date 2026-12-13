"use client";

import { useEffect, useRef, useState } from "react";
import { Transaction } from "@codemirror/state";
import { isolateHistory } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";
import { formatImageLine, galleryAt, galleryOpening, parseImageLine, type ImageValues } from "@/lib/image-line";
import type { ImageLayout } from "@/lib/media";
import { AnchoredPopover } from "../ui/popover";

/* The popover behind an image line's thumbnail (plan 5.3): layout (or, in a gallery, its columns),
   description, caption and source. It rewrites that line of Markdown — nothing else holds these. A
   layout applies at once; the text fields apply on Enter or when the popover closes. Each change is
   one step of the editor's undo. */

export type ImageTarget = { line: number; anchor: HTMLElement };
const layouts: { value: ImageLayout; label: string }[] = [
  { value: "normal", label: "单图" }, { value: "portrait", label: "竖图" }, { value: "screenshot", label: "截图" }, { value: "wide", label: "宽图" }
];

function read(view: EditorView, number: number) {
  if (number > view.state.doc.lines) return null;
  const line = view.state.doc.line(number);
  const image = parseImageLine(line.text);
  return image && { line, image, gallery: galleryAt(value => view.state.doc.line(value).text, number) };
}
function change(view: EditorView, from: number, to: number, insert: string) {
  if (view.state.sliceDoc(from, to) === insert) return;
  view.dispatch({ changes: { from, to, insert }, annotations: [Transaction.userEvent.of("input.image"), isolateHistory.of("full")] });
}
const validSource = (value: string) => {
  if (!value) return true;
  try { const url = new URL(value); return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password; } catch { return false; }
};

function ImageForm({ view, number, close }: { view: EditorView; number: number; close: () => void }) {
  const start = read(view, number);
  const [values, setValues] = useState<ImageValues>(() => ({ src: start?.image.src ?? "", alt: start?.image.alt ?? "", caption: start?.image.caption ?? "", source: start?.image.source ?? "", layout: start?.image.layout ?? "normal" }));
  const [columns, setColumns] = useState(start?.gallery?.columns ?? 2);
  const latest = useRef(values);
  latest.current = values;
  const sourceOk = validSource(values.source.trim());

  /** Write the line from `next`, if the line is still this image. */
  function write(next: ImageValues) {
    const current = read(view, number);
    if (!current || current.image.src !== next.src) return;
    const indent = /^\s*/.exec(current.line.text)![0];
    const source = validSource(next.source.trim()) ? next.source.trim() : current.image.source;
    change(view, current.line.from, current.line.to, indent + formatImageLine({ ...next, alt: next.alt.trim(), caption: next.caption.trim(), source }, !!current.gallery));
  }
  // Closing (Esc, a click outside) keeps what was typed.
  useEffect(() => () => write(latest.current), []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!start) return <p className="lk-pop-note">这一行已经不是图片了。</p>;
  const field = (key: "alt" | "caption" | "source", label: string, placeholder: string) => <label className="lk-image-field">
    <span>{label}</span>
    <input value={values[key]} placeholder={placeholder} maxLength={key === "alt" ? 300 : 500} aria-invalid={key === "source" && !sourceOk ? true : undefined}
      onChange={event => setValues(value => ({ ...value, [key]: event.target.value }))}
      onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); write(latest.current); close(); } }} />
  </label>;
  return <div className="lk-image-form">
    {start.gallery
      ? <div className="lk-segments lk-image-layouts" role="group" aria-label="图组列数">
        {([2, 3] as const).map(value => <button key={value} type="button" aria-pressed={columns === value} onClick={() => {
          setColumns(value);
          const open = view.state.doc.line(start.gallery!.line);
          change(view, open.from, open.to, galleryOpening(value));
        }}>{value === 2 ? "两列" : "三列"}</button>)}
      </div>
      : <div className="lk-segments lk-image-layouts" role="group" aria-label="排版">
        {layouts.map(layout => <button key={layout.value} type="button" aria-pressed={values.layout === layout.value} onClick={() => {
          const next = { ...latest.current, layout: layout.value };
          setValues(next); write(next);
        }}>{layout.label}</button>)}
      </div>}
    {field("alt", "描述", "给看不到图片的读者")}
    {field("caption", "图注", "显示在图片下方，可留空")}
    {field("source", "来源", "https://，可留空")}
    {!sourceOk && <p className="lk-image-error" role="alert">来源应为完整的 http(s) 地址，没有改动。</p>}
  </div>;
}

export function ImagePopover({ view, target, onClose }: { view: EditorView | null; target: ImageTarget | null; onClose: () => void }) {
  if (!view) return null;
  // The thumbnail is redrawn when its line changes; then the end of the line stands in for it.
  const anchor = () => {
    if (!target) return new DOMRect();
    if (target.anchor.isConnected) return target.anchor.getBoundingClientRect();
    const end = target.line <= view.state.doc.lines ? view.coordsAtPos(view.state.doc.line(target.line).to) : null;
    return end ? new DOMRect(end.left, end.top, 1, end.bottom - end.top) : new DOMRect();
  };
  return <AnchoredPopover open={!!target} onOpenChange={open => { if (!open) onClose(); }} closed={() => view.focus()} label="图片的排版和说明" className="lk-image-pop"
    anchor={anchor} within={view.scrollDOM} align="end">
    {target && <ImageForm key={target.line} view={view} number={target.line} close={onClose} />}
  </AnchoredPopover>;
}
