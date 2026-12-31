"use client";

import { useEffect, useRef, useState } from "react";
import { ApiError, apiRequest } from "@/lib/api-client";
import { COMMENT_LIMIT, COMMENT_NAME_LIMIT, COMMENT_WEBSITE_LIMIT, type CommentPage, type ReaderComment } from "@/lib/comments";
import { fullDateTime } from "@/lib/date-format";
import { Icon } from "../icon";
import { CommentAuthor } from "../comment-author";

export function ArticleComments({ slug }: { slug: string }) {
  const url = `/api/posts/${slug}/comments`;
  const [data, setData] = useState<CommentPage<ReaderComment>>();
  const [request, setRequest] = useState({ page: 1 });
  const [name, setName] = useState("");
  const [website, setWebsite] = useState("");
  const [markdown, setMarkdown] = useState("");
  const [privateOnly, setPrivateOnly] = useState(false);
  const [reply, setReply] = useState<ReaderComment | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const busy = loading || saving;

  // Personalized results must not be embedded in a prefetched article or a shared cache.
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true); setLoadError("");
    apiRequest<CommentPage<ReaderComment>>(`${url}?page=${request.page}`, { signal }).then(result => {
      if (!signal.aborted) setData(result);
    }).catch(failure => {
      if (signal.aborted) return;
      setData(undefined);
      setLoadError(failure instanceof ApiError && [403, 404].includes(failure.status) ? "评论已关闭。" : "暂时无法加载评论。");
    }).finally(() => { if (!signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [url, request]);

  async function save(item?: ReaderComment) {
    if (busy) return;
    const visibility = (item ? item.visibility === "public" : privateOnly) ? "private" : "public";
    const body = item ? { id: item.id, visibility } : { name, website, markdown, parentId: reply?.id ?? null, visibility };
    setError(""); setNotice(""); setSaving(true);
    try {
      await apiRequest(url, { method: item ? "PATCH" : "POST", body: JSON.stringify(body) });
      if (!item) { setMarkdown(""); setReply(null); setPrivateOnly(false); }
      setNotice(`${item ? "已修改" : "已发表"}，${visibility === "public" ? "所有人可见" : "仅作者和你可见"}。`);
      setRequest({ page: item ? data?.page ?? 1 : 1 });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "评论未保存，请重试。");
      if (failure instanceof ApiError && [403, 404].includes(failure.status)) setRequest({ page: request.page });
    } finally { setSaving(false); }
  }
  function changePage(page: number) {
    setNotice(""); setRequest({ page });
    list.current?.focus({ preventScroll: true });
    list.current?.scrollIntoView({ block: "start" });
  }

  return <section className="reader article-comments" aria-labelledby="comments-title" id="comments">
    <h2 id="comments-title">评论{data && <span>{data.total}</span>}</h2>
    {(data || markdown) && <form onSubmit={event => { event.preventDefault(); void save(); }}>
      <div className="comment-identity">
        <input aria-label="昵称" placeholder="昵称（必填）" value={name} required maxLength={COMMENT_NAME_LIMIT} disabled={saving} onChange={event => setName(event.target.value)} />
        <input aria-label="网站链接（选填）" type="url" inputMode="url" placeholder="网站链接（选填，https://…）" value={website} maxLength={COMMENT_WEBSITE_LIMIT} disabled={saving} onChange={event => setWebsite(event.target.value)} />
      </div>
      {reply && <div className="comment-row"><span>回复 {reply.name}</span><button type="button" className="text-button quiet" disabled={saving} onClick={() => setReply(null)}>取消回复</button></div>}
      <textarea ref={input} aria-label="评论内容" aria-describedby="comment-help" placeholder="写下你的想法…" rows={4} required maxLength={COMMENT_LIMIT}
        value={markdown} disabled={saving} onChange={event => setMarkdown(event.target.value)}
        onPaste={event => { if (event.clipboardData.files.length) { event.preventDefault(); setError("不支持粘贴图片或文件。"); } }}
        onDrop={event => { if (event.dataTransfer.files.length) { event.preventDefault(); setError("不支持拖入图片或文件。"); } }} />
      <p className="comment-help" id="comment-help">支持 Markdown；不支持图片、文件或链接。</p>
      <div className="comment-row comment-submit">
        <label title="仅作者和你可见；发表后可在此浏览器修改，清除本站 Cookie 后将无法修改。"><input type="checkbox" checked={privateOnly} disabled={saving} onChange={event => setPrivateOnly(event.target.checked)} />仅作者可见</label>
        <span>{markdown.length} / {COMMENT_LIMIT}</span>
        <button type="submit" className="btn btn-primary" disabled={busy || !name.trim() || !markdown.trim() || !data}>{reply ? "发表回复" : "发表评论"}</button>
      </div>
    </form>}
    {error && <p className="form-error" role="alert">{error}</p>}
    <p className="comment-help" role="status">{notice || (loading ? "正在加载评论…" : "")}</p>
    {loadError && <p className="public-error" role="alert"><Icon name="warning" />{loadError}<button type="button" className="text-button quiet" onClick={() => setRequest({ ...request })}>重试</button></p>}
    <div ref={list} tabIndex={-1} className="comment-list" aria-busy={loading}>
      {data?.items.map(item => <article className="reader-comment" key={item.id}>
        <header className="comment-row">
          {item.pinned && <span>[置顶]</span>}<CommentAuthor name={item.name} website={item.website} />{item.mine && <span>你</span>}
          <time dateTime={item.createdAt}>{fullDateTime(item.createdAt)}</time>
          {item.visibility === "private" && <span>仅作者可见</span>}
        </header>
        {item.replyTo && <p className="comment-quote">回复 {item.replyTo.name}：{item.replyTo.excerpt}</p>}
        <div className="comment-content" dangerouslySetInnerHTML={{ __html: item.html }} />
        <div className="comment-row">
          {item.visibility === "public" && <button type="button" className="text-button quiet" disabled={busy} onClick={() => {
            setReply(item); setNotice(""); setError(""); input.current?.focus(); input.current?.scrollIntoView({ block: "center" });
          }}>回复</button>}
          {item.mine && <button type="button" className="text-button quiet" disabled={busy} onClick={() => void save(item)}>
            {item.visibility === "public" ? "设为仅作者可见" : "设为所有人可见"}
          </button>}
        </div>
      </article>)}
      {data && data.pages > 1 && <nav aria-label="评论分页" className="comment-row">
        <button type="button" className="text-button quiet" disabled={busy || data.page === 1} onClick={() => changePage(data.page - 1)}><Icon name="previous" />上一页</button>
        <span>{data.page} / {data.pages}</span>
        <button type="button" className="text-button quiet" disabled={busy || data.page >= data.pages} onClick={() => changePage(data.page + 1)}>下一页<Icon name="next" /></button>
      </nav>}
    </div>
  </section>;
}
