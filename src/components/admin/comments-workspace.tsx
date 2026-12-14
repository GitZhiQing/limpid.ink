"use client";

import Link from "next/link";
import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fullDateTime } from "@/lib/admin-format";
import { apiRequest } from "@/lib/api-client";
import type { CommentFilter, Moderation, ModerationPage } from "@/lib/comments";
import { FilterChips, PageHeading, Toolbar } from "./admin-page";
import { Pager } from "./pager";
import { useToast } from "./ui/toast";

const filters: [CommentFilter, string][] = [["all", "全部"], ["public", "公开"], ["private", "仅博主可见"], ["hidden", "已隐藏"], ["pinned", "已置顶"]];
const actions = { hide: "隐藏", show: "取消隐藏", pin: "置顶", unpin: "取消置顶", delete: "删除" };

export function CommentsWorkspace({ initial }: { initial: ModerationPage }) {
  const [filter, setFilter] = useState<CommentFilter>("all");
  const [page, setPage] = useState(1);
  const toast = useToast();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ["admin-comments", filter, page],
    queryFn: ({ signal }) => apiRequest<ModerationPage>(`/api/admin/comments?filter=${filter}&page=${page}`, { signal }),
    initialData: filter === "all" && page === 1 ? initial : undefined,
    staleTime: 0, refetchOnWindowFocus: true
  });
  const update = useMutation({
    mutationFn: (change: Moderation) => apiRequest("/api/admin/comments", { method: "POST", body: JSON.stringify(change) }),
    onSuccess: (_, { action }) => toast.show({ message: `已${actions[action]}评论` }),
    onError: error => toast.show({ message: error.message, tone: "error" }),
    onSettled: () => client.invalidateQueries({ queryKey: ["admin-comments"] })
  });
  const { data } = query;
  const busy = update.isPending;
  return <section className="lk-page lk-comments">
    <PageHeading title="评论" summary={<>
      <Link href="/admin/settings/site#comments">全站评论{(data ?? initial).enabled ? "已开启" : "已关闭"}</Link> · 可在文章编辑器的“更多操作”中单独开关。
    </>} />
    <Toolbar label="评论工具">
      <FilterChips<CommentFilter> label="筛选评论" value={filter} onChange={value => { setFilter(value); setPage(1); }}
        options={filters.map(([value, label]) => ({ value, label, count: data?.counts[value] }))} />
      <button type="button" className="text-button quiet" onClick={() => void query.refetch()} disabled={busy || query.isFetching}>刷新</button>
    </Toolbar>
    {query.error && <p role="alert" className="form-error">{query.error.message}</p>}
    {query.isPending && <p role="status">正在读取评论…</p>}
    {data && !data.total && <p className="muted">{filter === "all" ? "还没有评论。" : "没有符合条件的评论。"}</p>}
    {data?.items.map(item => {
      const change = (action: Moderation["action"]) => update.mutate({ id: item.id, action });
      return <article key={item.id} className="lk-comment">
        <header>
          <strong>{item.name}</strong><time dateTime={item.createdAt}>{fullDateTime(item.createdAt)}</time>
          <span>{item.visibility === "private" ? "仅博主可见" : "公开"}</span>
          {item.hidden && <span>已隐藏</span>}{item.pinned && <span>已置顶</span>}
          <Link href={`/admin/posts/${item.articleId}`}>{item.title}</Link>
        </header>
        {item.replyTo && <p className="muted">回复 {item.replyTo.name}：{item.replyTo.excerpt}</p>}
        <p className="lk-comment-body">{item.markdown}</p>
        <footer>
          {item.visibility === "public" && !item.hidden && <button className="text-button" disabled={busy} onClick={() => change(item.pinned ? "unpin" : "pin")}>{item.pinned ? "取消置顶" : "置顶"}</button>}
          <button className="text-button" disabled={busy} onClick={() => change(item.hidden ? "show" : "hide")}>{item.hidden ? "取消隐藏" : "隐藏"}</button>
          <Dialog.Root>
            <Dialog.Trigger asChild><button className="text-button danger" disabled={busy}>删除</button></Dialog.Trigger>
            <Dialog.Portal>
              <Dialog.Overlay className="dialog-overlay" />
              <Dialog.Content className="confirm-dialog">
                <Dialog.Title>删除这条评论？</Dialog.Title>
                <Dialog.Description>将永久删除“{item.name}”在《{item.title}》下的这条评论，无法撤销。已有回复会保留，不再引用这条评论。</Dialog.Description>
                <div className="dialog-actions">
                  <Dialog.Close asChild><button className="btn btn-secondary">取消</button></Dialog.Close>
                  <Dialog.Close asChild><button className="btn btn-danger" onClick={() => change("delete")} disabled={busy}>确认删除</button></Dialog.Close>
                </div>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        </footer>
      </article>;
    })}
    {data && <Pager page={data.page} pages={data.pages} label="评论分页" disabled={busy} go={value => { setPage(value); window.scrollTo(0, 0); }} />}
  </section>;
}
