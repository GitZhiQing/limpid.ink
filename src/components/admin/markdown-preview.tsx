"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api-client";
import type { DraftInput, Taxonomy } from "@/lib/content";
import { ArticleFrame } from "@/components/public/article-frame";

export function MarkdownPreview({ draft, taxonomy, composing, publishedAt, enabled }: { draft: DraftInput; taxonomy: Taxonomy; composing: boolean; publishedAt: string | null; enabled: boolean }) {
  const [html, setHtml] = useState("");
  const [state, setState] = useState<"waiting" | "loading" | "ready" | "error">("waiting");
  const [, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const sequence = useRef(0);
  const mutation = useMutation({ mutationFn: ({ markdown, signal }: { markdown: string; signal: AbortSignal }) => apiRequest<{ html: string; sourceHash: string }>("/api/admin/preview", { method: "POST", signal, body: JSON.stringify({ markdown }) }) });
  const render = mutation.mutateAsync;
  useEffect(() => {
    const current = ++sequence.current;
    if (composing || !enabled) { setState("waiting"); return; }
    const controller = new AbortController();
    setState("waiting");
    const timer = window.setTimeout(async () => {
      setState("loading"); setError("");
      try {
        const result = await render({ markdown: draft.markdown, signal: controller.signal });
        if (sequence.current !== current || controller.signal.aborted) return;
        setHtml(result.html); setState("ready");
      } catch (failure) {
        if (sequence.current !== current || controller.signal.aborted) return;
        setError(failure instanceof Error ? failure.message : "预览失败。"); setState("error");
      }
    }, 450);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [draft.markdown, composing, render, enabled, retry]);
  return <section className="preview-pane" aria-label="文章预览">
    {state === "error" && <p className="preview-behind" role="status">预览没跟上，显示的是上一次的结果<button type="button" className="lk-link-button" onClick={() => setRetry(value => value + 1)}>重试</button></p>}
    <div className="preview-scroll" tabIndex={0} aria-label="预览内容">
      <div className="preview-shell">
        {!draft.markdown.trim() && !html
          ? <div className="preview-empty"><p>正文预览</p></div>
          : <ArticleFrame title={draft.title} slug={draft.slug} html={html} publishedAt={publishedAt ?? draft.publishedAt} category={taxonomy.categories.find(item => item.id === draft.categoryId) ?? null} tags={taxonomy.tags.filter(item => draft.tagIds.includes(item.id))} preview />}
      </div>
    </div>
  </section>;
}
