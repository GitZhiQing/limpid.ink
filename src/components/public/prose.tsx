"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { ImageViewer, imageGroup, type ImageViewerHandle } from "./image-viewer";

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
        copy.textContent = "已复制"; setMessage("代码已复制。");
      } catch { copy.textContent = "请选中复制"; setMessage("浏览器未允许复制，请选中代码后手动复制。"); }
      window.setTimeout(() => { if (copy.isConnected) copy.textContent = "复制"; }, 2000);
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
