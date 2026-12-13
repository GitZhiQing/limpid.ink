"use client";

import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { outline } from "@/lib/editor-blocks";
import type { EditorHandle } from "../markdown-editor";

/** The headings, faint, in the margin left of the text (edit view, when the writing area is at least
 *  1100px wide). A click goes to that heading; the one being read is darker. */
export function EditorOutline({ markdown, handle, scroller }: { markdown: string; handle: React.RefObject<EditorHandle | null>; scroller: React.RefObject<HTMLElement | null> }) {
  // Typing should not wait for the outline: it follows the text a moment later.
  const deferred = useDeferredValue(markdown);
  const items = useMemo(() => outline(deferred), [deferred]);
  const [wide, setWide] = useState(false);
  const [current, setCurrent] = useState<number | null>(null);
  useEffect(() => {
    const pane = scroller.current;
    if (!pane) return;
    const observer = new ResizeObserver(() => setWide(pane.clientWidth >= 1100));
    observer.observe(pane);
    return () => observer.disconnect();
  }, [scroller]);
  useEffect(() => {
    const pane = scroller.current;
    if (!pane || !wide || items.length < 2) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      const view = handle.current?.view;
      if (!view) return;
      const top = pane.getBoundingClientRect().top + 96;
      let found: number | null = null;
      for (const item of items) {
        if (item.line > view.state.doc.lines) break;
        const block = view.lineBlockAt(view.state.doc.line(item.line).from);
        if (view.documentTop + block.top > top) break;
        found = item.line;
      }
      setCurrent(found);
    };
    const scrolled = () => { if (!frame) frame = requestAnimationFrame(read); };
    read();
    pane.addEventListener("scroll", scrolled, { passive: true });
    return () => { cancelAnimationFrame(frame); pane.removeEventListener("scroll", scrolled); };
  }, [scroller, handle, items, wide]);
  if (!wide || items.length < 2) return null;
  return <nav className="editor-outline" aria-label="小标题">
    <ol>{items.map(item => <li key={`${item.line}-${item.text}`} data-level={item.level}>
      <button type="button" aria-current={current === item.line || undefined} onClick={() => handle.current?.goToLine(item.line)}>{item.text}</button>
    </li>)}</ol>
  </nav>;
}

