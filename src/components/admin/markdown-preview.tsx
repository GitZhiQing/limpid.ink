"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Idiomorph } from "idiomorph";
import { apiRequest } from "@/lib/api-client";
import type { DraftInput, Taxonomy } from "@/lib/content";
import { defaultSettings, type LineBreaks } from "@/lib/management";
import { ArticleFrame } from "@/components/public/article-frame";

/* The preview: rendered on the server by the same pipeline as the public page, a quarter
   second after typing stops; a result that arrives after a newer one is thrown away. Each result is
   merged into the page block by block (idiomorph), so unchanged images are not loaded again and the
   scroll position stays. Blocks carry their source line (`data-line`): the editor lines the two sides
   up by them, marks the block the caret is in, and a double click goes to that line. */

// Changing the site preference must refresh unchanged drafts, history and merge previews alike.
export const PreviewLineBreaks = createContext<LineBreaks>(defaultSettings.lineBreaks);
const WAIT = 250;
const morph = (element: HTMLDivElement, html: string) => { Idiomorph.morph(element, html, { morphStyle: "innerHTML" }); };

export function MarkdownPreview({ draft, taxonomy, composing, publishedAt, enabled, header, scrollRef, currentLine = null, onLine, onRendered }: {
  draft: DraftInput; taxonomy: Taxonomy; composing: boolean; publishedAt: string | null; enabled: boolean;
  /** Replaces the static title and meta line (the preview view edits them in place). */
  header?: React.ReactNode;
  scrollRef?: React.Ref<HTMLDivElement>;
  /** The source line the caret is on; its block gets a mark at the left. */
  currentLine?: number | null;
  /** A block was double-clicked: the line it starts on. */
  onLine?: (line: number) => void;
  /** The body changed or moved (new HTML, images loaded, a new width). */
  onRendered?: () => void;
}) {
  const lineBreaks = useContext(PreviewLineBreaks);
  const [html, setHtml] = useState("");
  const [state, setState] = useState<"waiting" | "loading" | "ready" | "error">("waiting");
  const [retry, setRetry] = useState(0);
  const sequence = useRef(0);
  const shell = useRef<HTMLDivElement>(null);
  const mark = useRef<HTMLDivElement>(null);
  const rendered = useRef(onRendered);
  rendered.current = onRendered;
  const mutation = useMutation({ mutationFn: ({ markdown, signal }: { markdown: string; signal: AbortSignal }) => apiRequest<{ html: string; sourceHash: string }>("/api/admin/preview", { method: "POST", signal, body: JSON.stringify({ markdown }) }) });
  const render = mutation.mutateAsync;
  useEffect(() => {
    const current = ++sequence.current;
    if (composing || !enabled) { setState("waiting"); return; }
    const controller = new AbortController();
    setState("waiting");
    const timer = window.setTimeout(async () => {
      setState("loading");
      try {
        const result = await render({ markdown: draft.markdown, signal: controller.signal });
        if (sequence.current !== current || controller.signal.aborted) return;
        setHtml(result.html); setState("ready");
      } catch {
        if (sequence.current !== current || controller.signal.aborted) return;
        setState("error");
      }
    }, WAIT);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [draft.markdown, composing, render, enabled, retry, lineBreaks]);

  /** Put the mark beside the block the caret is in: the last block starting at or before its line. */
  const place = useCallback(() => {
    const box = shell.current, bar = mark.current;
    if (!box || !bar) return;
    let best: HTMLElement | null = null, bestLine = 0;
    if (currentLine) for (const element of box.querySelectorAll<HTMLElement>(".prose [data-line]")) {
      const line = Number(element.dataset.line);
      if (line <= currentLine && line >= bestLine) { best = element; bestLine = line; }
    }
    if (!best) { bar.hidden = true; return; }
    const top = best.getBoundingClientRect().top - box.getBoundingClientRect().top;
    bar.hidden = false;
    bar.style.transform = `translateY(${Math.round(top)}px)`;
    bar.style.height = `${Math.round(best.getBoundingClientRect().height)}px`;
  }, [currentLine]);
  // The body is merged by the Prose effect, which runs before this one.
  useLayoutEffect(() => { place(); rendered.current?.(); }, [html, place]);
  useEffect(() => {
    const box = shell.current;
    if (!box) return;
    const observer = new ResizeObserver(() => { place(); rendered.current?.(); });
    observer.observe(box);
    return () => observer.disconnect();
  }, [place]);

  const empty = !draft.markdown.trim() && !html;
  return <section className="preview-pane" aria-label="文章预览" data-state={state}>
    {state === "error" && <p className="preview-behind" role="status">预览没跟上，显示的是上一次的结果<button type="button" className="lk-link-button" onClick={() => setRetry(value => value + 1)}>重试</button></p>}
    <div className="preview-scroll" ref={scrollRef} tabIndex={0} aria-label="预览内容" onDoubleClick={event => {
      const block = onLine && (event.target as Element).closest<HTMLElement>(".prose [data-line]");
      if (!block) return;
      window.getSelection()?.removeAllRanges();
      onLine(Number(block.dataset.line));
    }}>
      <div className="preview-shell" ref={shell}>
        <div className="preview-current" ref={mark} hidden aria-hidden="true" />
        <ArticleFrame title={draft.title} slug={draft.slug} html={html} update={morph} publishedAt={publishedAt ?? draft.publishedAt} header={header}
          category={taxonomy.categories.find(item => item.id === draft.categoryId) ?? null} tags={taxonomy.tags.filter(item => draft.tagIds.includes(item.id))} preview />
        {empty && <p className="preview-empty">正文预览</p>}
      </div>
    </div>
  </section>;
}
