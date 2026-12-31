"use client";

import { useEffect, useRef } from "react";
import type { EditorView } from "@codemirror/view";
import { anchorsBetween, mapScroll, type Anchor, type Side } from "@/lib/scroll-map";

/* Split-view scrolling. The preview's blocks carry the line they start on; the top of that
   line in the source and the top of the block in the preview are a matching pair, and positions in
   between are interpolated. Only the side being worked on (the last one wheeled, touched, clicked or
   typed in) moves the other, so the two never pull at each other. */

function anchors(view: EditorView, source: HTMLElement, preview: HTMLElement): Anchor[] {
  const sourceBox = source.getBoundingClientRect(), previewBox = preview.getBoundingClientRect();
  const documentTop = view.documentTop - sourceBox.top + source.scrollTop;
  const lines = view.state.doc.lines;
  const points: Anchor[] = [];
  for (const block of preview.querySelectorAll<HTMLElement>(".prose [data-line]")) {
    const line = Number(block.dataset.line);
    if (!line || line > lines) continue;
    points.push({
      source: documentTop + view.lineBlockAt(view.state.doc.line(line).from).top,
      preview: block.getBoundingClientRect().top - previewBox.top + preview.scrollTop
    });
  }
  return anchorsBetween(points, source.scrollHeight - source.clientHeight, preview.scrollHeight - preview.clientHeight);
}

/** Keep the two panes of the split view together while `active`. Returns a function to call when the
 *  preview has changed: the side being worked on stays put and the other follows. */
export function useScrollSync({ source, preview, view, active }: {
  source: React.RefObject<HTMLElement | null>; preview: React.RefObject<HTMLElement | null>; view: () => EditorView | null; active: boolean;
}) {
  const follow = useRef<() => void>(() => undefined);
  const viewRef = useRef(view);
  viewRef.current = view;
  useEffect(() => {
    const panes = { source: source.current, preview: preview.current };
    if (!active || !panes.source || !panes.preview) { follow.current = () => undefined; return; }
    const sides = panes as Record<Side, HTMLElement>;
    let driver: Side = "source", frame = 0;
    let settle = 0;
    const align = (from: Side, again = 2) => {
      const editor = viewRef.current();
      if (!editor) return;
      const to: Side = from === "source" ? "preview" : "source";
      const sourceEnd = sides.source.scrollHeight - sides.source.clientHeight;
      // Reaching the bottom should bring the preview all the way down as well; the last segment is
      // steep because the preview keeps bottom room, so a few pixels short would leave it far behind.
      const fromValue = from === "source" && sides.source.scrollTop >= sourceEnd - 8 ? sourceEnd : sides[from].scrollTop;
      const target = Math.round(mapScroll(anchors(editor, sides.source, sides.preview), fromValue, from));
      if (Math.abs(sides[to].scrollTop - target) <= 1) return;
      sides[to].scrollTop = target;
      // Lines far from where the source was are only estimated until shown; check again once measured.
      if (to === "source" && again > 0) { cancelAnimationFrame(settle); settle = requestAnimationFrame(() => { settle = requestAnimationFrame(() => align(from, again - 1)); }); }
    };
    const claims = { source: () => { driver = "source"; }, preview: () => { driver = "preview"; } };
    const scrolled = (side: Side) => () => {
      if (driver !== side || frame) return;
      frame = requestAnimationFrame(() => { frame = 0; align(side); });
    };
    const scrolls = { source: scrolled("source"), preview: scrolled("preview") };
    const events = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    for (const side of ["source", "preview"] as const) {
      for (const name of events) sides[side].addEventListener(name, claims[side], { passive: true, capture: true });
      sides[side].addEventListener("scroll", scrolls[side], { passive: true });
    }
    follow.current = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; align(driver); }); };
    // CodeMirror measures off-screen lines as they are revealed, so the source height can settle a few
    // pixels after the scroll event; follow again when either pane's content changes size.
    const watch = new ResizeObserver(() => follow.current());
    watch.observe(sides.source.querySelector(".source-column") ?? sides.source);
    watch.observe(sides.preview.querySelector(".preview-shell") ?? sides.preview);
    follow.current();
    return () => {
      cancelAnimationFrame(frame); cancelAnimationFrame(settle);
      follow.current = () => undefined;
      watch.disconnect();
      for (const side of ["source", "preview"] as const) {
        for (const name of events) sides[side].removeEventListener(name, claims[side], { capture: true });
        sides[side].removeEventListener("scroll", scrolls[side]);
      }
    };
  }, [active, source, preview]);
  return follow;
}
