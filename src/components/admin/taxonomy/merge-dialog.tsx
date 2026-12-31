"use client";

import { useEffect, useMemo, useState } from "react";
import * as Dialog from "@/components/ui/dialog";
import type { Term, TermKind } from "@/lib/taxonomy";
import { matchTerm } from "@/lib/taxonomy";

/** Merge one or more items into a searched target, with the effect stated before confirming. */
export function MergeDialog({ open, kind, sources, targets, busy, onClose, onConfirm }: {
  open: boolean; kind: TermKind; sources: Term[]; targets: Term[]; busy?: boolean;
  onClose: () => void; onConfirm: (target: Term) => void | Promise<void>;
}) {
  const [keyword, setKeyword] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const sourceIds = sources.map(item => item.id).join(",");

  useEffect(() => {
    if (!open) return;
    setKeyword("");
    setSelected(null);
  }, [open, sourceIds]);

  const results = useMemo(() => {
    const list = targets.filter(target => !keyword.trim() || matchTerm(target, keyword) > 0)
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "zh-CN"));
    return list;
  }, [targets, keyword]);

  const label = kind === "category" ? "分类" : "标签";
  const names = sources.slice(0, 3).map(item => `${kind === "tag" ? "#" : ""}${item.name}`).join("、");
  const more = sources.length > 3 ? ` 等 ${sources.length} 个${label}` : "";
  const target = targets.find(item => item.id === selected) ?? null;

  return <Dialog.Root open={open} onOpenChange={next => { if (!next && !busy) onClose(); }}>
    <Dialog.Content variant="confirm" className="lk-taxonomy-dialog" aria-describedby="taxonomy-merge-description">
      <Dialog.Title>合并{label}</Dialog.Title>
      <Dialog.Description id="taxonomy-merge-description">
        将 {names}{more} 合并到目标。旧网址会跳转到目标，历史版本和文章内容不改；合并后可在提示条里撤销。
      </Dialog.Description>
      <label className="lk-merge-search">
        <span className="sr-only">搜索要合并到的{label}</span>
        <input autoFocus type="search" value={keyword} onChange={event => setKeyword(event.target.value)} placeholder={`搜索${label}名称或网址名`} />
      </label>
      <div className="lk-merge-targets" role="radiogroup" aria-label={`选择要合并到的${label}`}>
        {results.length ? results.map(item => <label key={item.id} className="lk-merge-target" data-selected={selected === item.id || undefined}>
          <input type="radio" name={`merge-${kind}-target`} checked={selected === item.id} onChange={() => setSelected(item.id)} />
          <span className="lk-merge-target-name">{kind === "tag" && <span className="lk-tag-hash" aria-hidden="true">#</span>}{item.name}</span>
          <small>{item.publicCount} 篇公开 · {item.count} 篇在用</small>
        </label>) : <p className="lk-merge-empty">{keyword.trim() ? `没有匹配的${label}。` : `没有可合并到的${label}。`}</p>}
      </div>
      <div className="dialog-actions">
        <Dialog.Close asChild><button type="button" className="btn btn-secondary" disabled={busy}>取消</button></Dialog.Close>
        <button type="button" className="btn btn-primary" disabled={busy || !target} onClick={() => { if (target) void onConfirm(target); }}>{busy ? "正在合并…" : target ? `合并到${kind === "tag" ? " #" : " "}${target.name}` : "合并"}</button>
      </div>
    </Dialog.Content>
  </Dialog.Root>;
}
