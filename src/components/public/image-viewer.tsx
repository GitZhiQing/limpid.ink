"use client";

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";

export type ViewerImage = { src: string; alt: string; caption?: string };
export type ImageViewerHandle = { open: (images: ViewerImage[], index: number, trigger: HTMLElement | null) => void };
type View = { scale: number; x: number; y: number };

const MIN = 1, MAX = 8, STEP = 1.5, CLICK_ZOOM = 2.5;
const FIT: View = { scale: 1, x: 0, y: 0 };
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Full-window image viewer shared by articles and moments.
 *  - The image is centred and fitted to the window on a dark backdrop.
 *  - Zoom with the − / + buttons, the − + 0 keys, the mouse wheel or a pinch. Clicking the image zooms in
 *    at that point; clicking again returns to the fitted size. Drag to move a zoomed image.
 *  - In a group (gallery or moment): previous / next buttons, ← →, swipe, and an "n / total" counter.
 *  - "Open original" in a new tab. Close with the button, Esc, or a click on the dark area. */
export const ImageViewer = forwardRef<ImageViewerHandle>(function ImageViewer(_, ref) {
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLImageElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const [images, setImages] = useState<ViewerImage[]>([]);
  const [index, setIndex] = useState(0);
  const [view, setView] = useState<View>(FIT);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ x: number; y: number; view: View; distance: number; onImage: boolean; moved: boolean } | null>(null);
  const image = images[index];
  const many = images.length > 1;
  const zoomed = view.scale > MIN;

  // Keep a zoomed image from being dragged out of sight: its edges may not pass the stage's edges.
  const bounded = useCallback((next: View): View => {
    const img = picture.current, area = stage.current;
    if (!img || !area || next.scale <= MIN) return FIT;
    const limitX = Math.max(0, (img.offsetWidth * next.scale - area.clientWidth) / 2);
    const limitY = Math.max(0, (img.offsetHeight * next.scale - area.clientHeight) / 2);
    return { scale: next.scale, x: clamp(next.x, -limitX, limitX), y: clamp(next.y, -limitY, limitY) };
  }, []);
  // Zoom about a point (relative to the image's resting centre), keeping that point under the pointer.
  const zoomTo = useCallback((scale: number, point = { x: 0, y: 0 }) => {
    setView(current => {
      const target = clamp(scale, MIN, MAX);
      if (target === MIN) return FIT;
      const ratio = target / current.scale;
      return bounded({ scale: target, x: point.x - (point.x - current.x) * ratio, y: point.y - (point.y - current.y) * ratio });
    });
  }, [bounded]);
  const show = useCallback((next: number) => { setIndex(next); setLoaded(false); setFailed(false); setView(FIT); }, []);
  const go = useCallback((step: number) => { if (images.length > 1) show((index + step + images.length) % images.length); }, [images.length, index, show]);

  useImperativeHandle(ref, () => ({
    open(list, start, from) {
      trigger.current = from;
      setImages(list); show(clamp(start, 0, Math.max(0, list.length - 1)));
      if (!dialog.current?.open) dialog.current?.showModal();
    }
  }), [show]);

  // Point relative to the image's resting centre (its layout box, unaffected by the zoom transform).
  const local = useCallback((clientX: number, clientY: number) => {
    const area = stage.current!.getBoundingClientRect(), img = picture.current;
    const centerX = area.left + (img ? img.offsetLeft + img.offsetWidth / 2 : area.width / 2);
    const centerY = area.top + (img ? img.offsetTop + img.offsetHeight / 2 : area.height / 2);
    return { x: clientX - centerX, y: clientY - centerY };
  }, []);

  // The wheel zooms instead of scrolling the page behind. React registers wheel listeners as passive,
  // so this one is attached directly to be allowed to cancel the scroll (and trackpad pinch).
  useEffect(() => {
    const area = stage.current;
    if (!area) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      if (!picture.current || failed) return;
      const factor = Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.002));
      setView(current => {
        const target = clamp(current.scale * factor, MIN, MAX);
        if (target === MIN) return FIT;
        const point = local(event.clientX, event.clientY), ratio = target / current.scale;
        return bounded({ scale: target, x: point.x - (point.x - current.x) * ratio, y: point.y - (point.y - current.y) * ratio });
      });
    };
    area.addEventListener("wheel", wheel, { passive: false });
    return () => area.removeEventListener("wheel", wheel);
  }, [bounded, failed, local]);

  // Preload the neighbours so stepping through a group is instant.
  useEffect(() => {
    if (!many) return;
    for (const step of [1, -1]) { const next = images[(index + step + images.length) % images.length]; if (next) new Image().src = next.src; }
  }, [index, images, many]);

  function keys(event: React.KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "ArrowRight") { event.preventDefault(); go(1); }
    else if (event.key === "ArrowLeft") { event.preventDefault(); go(-1); }
    else if (event.key === "+" || event.key === "=") { event.preventDefault(); zoomTo(view.scale * STEP); }
    else if (event.key === "-" || event.key === "_") { event.preventDefault(); zoomTo(view.scale / STEP); }
    else if (event.key === "0") { event.preventDefault(); setView(FIT); }
  }
  function down(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || (event.target as Element).closest("button, a")) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    event.currentTarget.setPointerCapture(event.pointerId);
    const points = [...pointers.current.values()];
    const distance = points.length === 2 ? Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y) : 0;
    const onImage = gesture.current?.onImage || (event.target as Element) === picture.current;
    gesture.current = { x: event.clientX, y: event.clientY, view, distance, onImage, moved: points.length > 1 };
  }
  function move(event: React.PointerEvent) {
    const start = gesture.current;
    if (!start || !pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const points = [...pointers.current.values()];
    if (points.length === 2 && start.distance) {
      const distance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
      zoomTo(start.view.scale * distance / start.distance, local((points[0].x + points[1].x) / 2, (points[0].y + points[1].y) / 2));
      return;
    }
    const dx = event.clientX - start.x, dy = event.clientY - start.y;
    if (Math.abs(dx) + Math.abs(dy) > 5) start.moved = true;
    if (start.view.scale > MIN && start.moved) setView(bounded({ ...start.view, x: start.view.x + dx, y: start.view.y + dy }));
  }
  function up(event: React.PointerEvent) {
    const start = gesture.current;
    pointers.current.delete(event.pointerId);
    if (!start || pointers.current.size) return;
    gesture.current = null;
    const dx = event.clientX - start.x, dy = event.clientY - start.y;
    // A horizontal swipe at the fitted size steps through the group.
    if (start.view.scale === MIN && many && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) { go(dx < 0 ? 1 : -1); return; }
    if (start.moved) return;
    if (start.onImage && !failed) { if (start.view.scale > MIN) setView(FIT); else zoomTo(CLICK_ZOOM, local(event.clientX, event.clientY)); }
    else if (!start.onImage) dialog.current?.close();
  }

  const percent = Math.round(view.scale * 100);
  return <dialog ref={dialog} className="image-viewer" aria-label="查看完整图片" onKeyDown={keys}
    onClose={() => { setView(FIT); pointers.current.clear(); gesture.current = null; trigger.current?.focus({ preventScroll: true }); }}>
    <div className="image-viewer-bar">
      <span className="image-viewer-title">{many && <span className="image-viewer-count">{index + 1} / {images.length}</span>}{image?.caption || image?.alt || "完整图片"}</span>
      <span className="image-viewer-tools">
        <button type="button" className="image-viewer-button" aria-label="缩小" title="缩小（−）" disabled={!zoomed || failed} onClick={() => zoomTo(view.scale / STEP)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12" /></svg></button>
        <button type="button" className="image-viewer-zoom" aria-label={zoomed ? `当前 ${percent}%，恢复适合窗口` : "适合窗口"} title="适合窗口（0）" disabled={!zoomed} onClick={() => setView(FIT)}>{zoomed ? `${percent}%` : "适合"}</button>
        <button type="button" className="image-viewer-button" aria-label="放大" title="放大（+）" disabled={view.scale >= MAX || failed || !image} onClick={() => zoomTo(view.scale * STEP)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12M12 6v12" /></svg></button>
        <span className="image-viewer-divider" aria-hidden="true" />
        {image && <a className="image-viewer-button" href={image.src} target="_blank" rel="noopener" aria-label="在新标签页打开原图" title="打开原图"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 5h5v5M19 5l-8 8M17 14v5H5V7h5" /></svg></a>}
        <button type="button" className="image-viewer-button" aria-label="关闭" title="关闭（Esc）" autoFocus onClick={() => dialog.current?.close()}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg></button>
      </span>
    </div>
    <div ref={stage} className="image-viewer-stage" data-zoomed={zoomed || undefined} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      {image && !failed && <>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img ref={node => { picture.current = node; if (node?.complete && node.naturalWidth && !loaded) setLoaded(true); }} key={image.src} src={image.src} alt={image.alt} draggable={false} data-loaded={loaded || undefined}
          style={{ transform: zoomed ? `translate(${view.x}px, ${view.y}px) scale(${view.scale})` : undefined }}
          onLoad={() => setLoaded(true)} onError={() => setFailed(true)} />
        {!loaded && <span className="image-viewer-status" role="status">正在加载原图…</span>}
      </>}
      {failed && <span className="image-viewer-status" role="alert">原图加载失败。<a href={image?.src} target="_blank" rel="noopener">在新标签页打开</a></span>}
      {many && <>
        <button type="button" className="image-viewer-nav previous" aria-label="上一张" title="上一张（←）" onClick={() => go(-1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7" /></svg></button>
        <button type="button" className="image-viewer-nav next" aria-label="下一张" title="下一张（→）" onClick={() => go(1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg></button>
      </>}
    </div>
    {image?.caption && image.alt && image.caption !== image.alt && <p className="image-viewer-caption">{image.alt}</p>}
  </dialog>;
});

/** The images of the group a trigger belongs to (an article gallery), and the trigger's position. */
export function imageGroup(trigger: HTMLElement): { images: ViewerImage[]; index: number } {
  const group = trigger.closest(".image-grid");
  const triggers = group ? [...group.querySelectorAll<HTMLElement>("[data-image-view]")] : [trigger];
  return {
    images: triggers.map(item => {
      const img = item.querySelector("img");
      const caption = item.closest("figure")?.querySelector("figcaption")?.childNodes[0]?.textContent?.trim() ?? "";
      return { src: item.dataset.fullSrc || img?.dataset.fullSrc || img?.currentSrc || img?.src || "", alt: img?.alt ?? "", caption };
    }),
    index: Math.max(0, triggers.indexOf(trigger))
  };
}
