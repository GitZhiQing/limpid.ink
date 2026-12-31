"use client";

import { useEffect, useRef, useState } from "react";
import { Transaction } from "@codemirror/state";
import { isolateHistory } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";
import { defaultPlacement, formatImageLine, galleryAt, galleryOpening, imageWidth, parseImageLine, type ImageAlign, type ImageValues } from "@/lib/image-line";
import { Icon } from "@/components/icon";
import { AnchoredPopover } from "../ui/popover";

/* The popover behind an image line's thumbnail: layout (or, in a gallery, its columns),
   description, caption and source. It rewrites that line of Markdown — nothing else holds these. A
   layout applies at once; the text fields apply on Enter or when the popover closes. Each change is
   one step of the editor's undo. */

export type ImageTarget = { line: number; anchor: HTMLElement; rect: DOMRect };
const alignments = [
  { value: "left", label: "居左", icon: "alignLeft" },
  { value: "center", label: "居中", icon: "alignCenter" },
  { value: "right", label: "居右", icon: "alignRight" }
] as const;
const legacyNames = { portrait: "竖图", screenshot: "截图", wide: "宽图" };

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
  const [values, setValues] = useState<ImageValues>(() => start?.image ?? { src: "", alt: "", caption: "", source: "", layout: "normal" });
  const [columns, setColumns] = useState(start?.gallery?.columns ?? 2);
  const [typedWidth, setTypedWidth] = useState<string | null>(null);
  const align = values.align ?? defaultPlacement.align;
  const width = values.width ?? defaultPlacement.width;
  const legacy = values.layout === "normal" ? null : legacyNames[values.layout];
  const draft = typedWidth === null ? null : imageWidth.safeParse(typedWidth);
  const sourceOk = validSource(values.source.trim());
  const latest = useRef(values);
  // Closing by Escape may unmount the field before blur. Commit a valid number as one undo step.
  latest.current = draft?.success ? { ...values, layout: "normal", width: draft.data } : values;

  /** Write the line from `next`, if the line is still this image. */
  function write(next: ImageValues) {
    const current = read(view, number);
    if (view.state.readOnly || !current || current.image.src !== next.src) return;
    // Opening an existing image (including hand-written or legacy syntax) is not an edit.
    const { image } = current;
    if (image.layout === next.layout && image.align === next.align && image.width === next.width &&
        image.alt === next.alt && image.caption === next.caption && image.source === next.source) return;
    const indent = /^\s*/.exec(current.line.text)![0];
    const source = validSource(next.source.trim()) ? next.source.trim() : current.image.source;
    change(view, current.line.from, current.line.to, indent + formatImageLine({ ...next, alt: next.alt.trim(), caption: next.caption.trim(), source }, !!current.gallery));
  }
  function place(patch: { align?: ImageAlign; width?: number }) {
    const next: ImageValues = { ...latest.current, layout: "normal", ...patch };
    setTypedWidth(null);
    setValues(next);
    latest.current = next;
    write(next);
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
      : <div className="lk-image-placement">
        <div className="lk-image-field">
          <span>对齐</span>
          <div className="lk-segments" role="group" aria-label="图片对齐">
            {alignments.map(option => <button key={option.value} type="button" aria-pressed={align === option.value}
              onClick={() => place({ align: option.value })}><Icon name={option.icon} />{option.label}</button>)}
          </div>
        </div>
        <div className="lk-image-field">
          <span>宽度</span>
          <div className="lk-image-width">
            <div className="lk-segments" role="group" aria-label="常用宽度">
              {[25, 50, 75, 100].map(value => <button key={value} type="button" onClick={() => place({ width: value })}
                aria-pressed={draft ? draft.data === value : !legacy && width === value}>{value}%</button>)}
            </div>
            <label className="lk-image-percent">
              <input type="number" min={1} max={100} step={1} inputMode="numeric" aria-label="图片宽度百分比" placeholder="—"
                value={typedWidth ?? (legacy ? "" : String(width))} aria-invalid={draft && !draft.success ? true : undefined}
                onFocus={event => event.target.select()} onChange={event => setTypedWidth(event.target.value)}
                onBlur={() => { if (draft?.success) place({ width: draft.data }); else setTypedWidth(null); }}
                onKeyDown={event => {
                  if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                  event.preventDefault();
                  if (draft?.success) place({ width: draft.data });
                }} />
              <span aria-hidden="true">%</span>
            </label>
          </div>
        </div>
        <footer>
          {draft && !draft.success ? <p className="lk-image-error" role="alert">请输入 1 到 100 的整数。</p>
            : <p className="lk-image-hint">{legacy ? `沿用旧版${legacy}，调整后改用百分比。` : width === 100 ? "图片占满正文，缩小后可见对齐效果。" : "宽度按正文计算，图片保持原比例。"}</p>}
          <button type="button" className="lk-image-reset" disabled={!legacy && align === "center" && width === 100 && !draft}
            onClick={() => place(defaultPlacement)}>恢复默认</button>
        </footer>
      </div>}
    {field("alt", "描述", "给看不到图片的读者")}
    {field("caption", "图注", "显示在图片下方，可留空")}
    {field("source", "来源", "https://，可留空")}
    {!sourceOk && <p className="lk-image-error" role="alert">来源应为完整的 http(s) 地址，没有改动。</p>}
  </div>;
}

export function ImagePopover({ view, target, onClose }: { view: EditorView | null; target: ImageTarget | null; onClose: () => void }) {
  if (!view) return null;
  // The thumbnail is redrawn when its line changes; find the current one by line so the card
  // stays attached instead of jumping to a stale line-end coordinate.
  const anchor = () => {
    if (!target) return new DOMRect();
    const thumb = view.dom.querySelector<HTMLElement>(`.cm-image-thumb[data-line="${target.line}"]`);
    if (thumb) return thumb.getBoundingClientRect();
    if (target.anchor.isConnected) return target.anchor.getBoundingClientRect();
    const end = target.line <= view.state.doc.lines ? view.coordsAtPos(view.state.doc.line(target.line).to) : null;
    return end ? new DOMRect(end.left, end.top, 1, end.bottom - end.top) : target.rect;
  };
  return <AnchoredPopover open={!!target} onOpenChange={open => { if (!open) onClose(); }} closed={() => view.focus()} label="图片的排版和说明" className="lk-image-pop"
    anchor={anchor} within={view.scrollDOM} align="end">
    {target && <ImageForm key={target.line} view={view} number={target.line} close={onClose} />}
  </AnchoredPopover>;
}
