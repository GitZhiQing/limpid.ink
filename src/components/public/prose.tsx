"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { ImageViewer, imageGroup, type ImageViewerHandle } from "./image-viewer";

const copyTimers = new WeakMap<HTMLButtonElement, number>();
const flashTimers = new WeakMap<Element, number>();

/** The icon button has no visible text: data-copied swaps the copy glyph for a check and the label
 *  says what success or failure means. Both return to "复制代码" after two seconds. */
function copyFeedback(button: HTMLButtonElement, copied: boolean, fallback: string) {
  window.clearTimeout(copyTimers.get(button));
  button.removeAttribute("data-copied");
  const label = copied ? "已复制代码" : fallback || "复制代码";
  button.setAttribute("aria-label", label);
  button.setAttribute("title", label);
  if (copied) button.setAttribute("data-copied", "");
  copyTimers.set(button, window.setTimeout(() => {
    button.removeAttribute("data-copied");
    button.setAttribute("aria-label", "复制代码");
    button.setAttribute("title", "复制代码");
    copyTimers.delete(button);
  }, 2000));
}

/** The article body. `update` (the editor's preview) takes over writing the HTML into the element, so
 *  it can change only the blocks that changed; public pages leave it to React. */
export function Prose({ html, update }: { html: string; update?: (element: HTMLDivElement, html: string) => void }) {
  const viewer = useRef<ImageViewerHandle>(null);
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (update && body.current) update(body.current, html); }, [html, update]);
  const [message, setMessage] = useState("");

  async function click(event: React.MouseEvent<HTMLDivElement>) {
    const element = event.target as HTMLElement;
    const copy = element.closest<HTMLButtonElement>("button[data-code-copy]");
    if (copy) {
      const text = copy.closest(".code-block")?.querySelector("pre code")?.textContent ?? "";
      try {
        if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(text);
        else {
          const area = document.createElement("textarea"); area.value = text;
          area.style.position = "fixed"; area.style.opacity = "0"; document.body.appendChild(area);
          area.select(); const ok = document.execCommand("copy"); area.remove(); copy.focus();
          if (!ok) throw new Error("copy");
        }
        copyFeedback(copy, true, ""); setMessage("代码已复制。");
      } catch { copyFeedback(copy, false, "复制失败，请手动复制代码"); setMessage("浏览器未允许复制，请选中代码后手动复制。"); }
      return;
    }
    const footnote = element.closest<HTMLAnchorElement>("a[data-footnote-ref], a[data-footnote-backref]");
    if (footnote) {
      const id = decodeURIComponent(footnote.hash.replace(/^#/, ""));
      const target = id ? document.getElementById(id) : null;
      const mark = target?.closest(".footnotes li") ?? target?.closest("sup") ?? target;
      if (mark) {
        window.clearTimeout(flashTimers.get(mark));
        mark.classList.remove("is-target");
        void (mark as HTMLElement).offsetWidth;
        mark.classList.add("is-target");
        flashTimers.set(mark, window.setTimeout(() => { mark.classList.remove("is-target"); flashTimers.delete(mark); }, 1600));
      }
      return;
    }
    const view = element.closest<HTMLButtonElement>("button[data-image-view]");
    if (view?.querySelector("img")) {
      const { images, index } = imageGroup(view);
      viewer.current?.open(images, index, view);
    }
  }
  return <>
    <div ref={body} className="prose" onClick={click} onErrorCapture={event => {
      if (event.target instanceof HTMLImageElement) { event.target.closest("figure")?.setAttribute("data-image-failed", "true"); setMessage("图片加载失败，正文仍可阅读。"); }
    }} {...(update ? {} : { dangerouslySetInnerHTML: { __html: html } })} />
    <span className="sr-only" role="status" aria-live="polite">{message}</span>
    <ImageViewer ref={viewer} />
  </>;
}
