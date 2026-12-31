"use client";

import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api-client";
import { shortDate } from "@/lib/date-format";
import type { WithUndo } from "@/lib/undo";
import { likelyDuplicates, live, matchTerm, type TaxonomyOverview, type Term } from "@/lib/taxonomy";
import { Icon } from "../icon";
import { Menu } from "./ui/popover";
import { useToast } from "./ui/toast";
import { taxonomyKey, useTaxonomy } from "./editor/taxonomy-state";
import { TaxonomyLayout } from "./taxonomy/taxonomy-layout";
import { MergeDialog } from "./taxonomy/merge-dialog";
import { TaxonomyField } from "./taxonomy/taxonomy-field";

/* The tag manager: one table for search, tidying, bulk merging and cleaning up. Tags are created
   while writing; this page is for merging duplicates, fixing names and addresses, and deleting
   unused ones. Merged tags stay listed under "已合并", where they can be split off again. */

type View = "all" | "unused" | "once" | "duplicates" | "merged";
type Sort = { key: "name" | "slug" | "publicCount" | "count" | "lastUsedAt"; desc: boolean };

export function TagsWorkspace({ initial }: { initial: TaxonomyOverview }) {
  const client = useQueryClient();
  const toast = useToast();
  const taxonomy = useTaxonomy(initial);
  const all = taxonomy.data?.tags ?? [];
  const tags = live(all);
  const [view, setView] = useState<View>("all");
  const [sort, setSort] = useState<Sort>({ key: "count", desc: true });
  const [keyword, setKeyword] = useState("");
  const [checked, setChecked] = useState<string[]>([]);
  const [mergeSources, setMergeSources] = useState<Term[]>([]);
  const [mergeBusy, setMergeBusy] = useState(false);
  const groups = useMemo(() => likelyDuplicates(tags), [tags]);
  const merged = all.filter(tag => tag.mergedInto);
  const byId = new Map(all.map(tag => [tag.id, tag]));
  const source = view === "merged" ? merged : view === "unused" ? tags.filter(tag => !tag.references) : view === "once" ? tags.filter(tag => tag.count === 1) : tags;
  const shown = source
    .filter(tag => !keyword.trim() || matchTerm(tag, keyword) > 0)
    .sort((a, b) => {
      const direction = sort.desc ? -1 : 1;
      const value = (tag: Term) => sort.key === "lastUsedAt" ? tag.lastUsedAt ?? "" : tag[sort.key];
      const left = value(a), right = value(b);
      return (typeof left === "number" && typeof right === "number" ? left - right : String(left).localeCompare(String(right), "zh-CN")) * direction || a.name.localeCompare(b.name, "zh-CN");
    });
  const visibleGroups = groups.filter(group => !keyword.trim() || group.some(tag => matchTerm(tag, keyword) > 0));
  const refresh = async () => { await Promise.all([client.invalidateQueries({ queryKey: taxonomyKey }), client.invalidateQueries({ queryKey: ["overview"] }), client.invalidateQueries({ queryKey: ["admin-posts"] })]); };
  const fail = (failure: unknown, fallback: string) => toast.show({ message: failure instanceof Error ? failure.message : fallback, tone: "error" });

  async function change(tag: Term, values: { name?: string; slug?: string }) {
    try {
      const result = await apiRequest<WithUndo<object>>(`/api/admin/taxonomy/${tag.id}`, { method: "PATCH", body: JSON.stringify({ kind: "tag", expectedVersion: tag.version, ...values }) });
      await refresh();
      toast.show({ message: values.name ? `已改名为 #${values.name}` : "已修改网址名", undo: result.undo, after: refresh });
      return true;
    } catch (failure) { fail(failure, "没能修改。"); return false; }
  }
  async function merge(ids: string[], into: Term) {
    setMergeBusy(true);
    try {
      const result = await apiRequest<WithUndo<object>>("/api/admin/taxonomy", { method: "POST", body: JSON.stringify({ action: "merge", kind: "tag", ids, into: into.id }) });
      setChecked([]); setMergeSources([]); await refresh();
      toast.show({ message: `已把 ${ids.length} 个标签合并到 #${into.name}`, undo: result.undo, after: refresh });
      return true;
    } catch (failure) { fail(failure, "没能合并。"); return false; }
    finally { setMergeBusy(false); }
  }
  async function remove(ids: string[]) {
    try {
      const result = await apiRequest<WithUndo<object>>("/api/admin/taxonomy", { method: "POST", body: JSON.stringify({ action: "delete", kind: "tag", ids }) });
      setChecked([]); await refresh();
      toast.show({ message: `已删除 ${ids.length} 个标签`, undo: result.undo, after: refresh });
    } catch (failure) { fail(failure, "没能删除。"); }
  }
  async function unmerge(tag: Term) {
    try {
      await apiRequest(`/api/admin/taxonomy/${tag.id}`, { method: "PATCH", body: JSON.stringify({ kind: "tag", expectedVersion: tag.version, action: "unmerge" }) });
      await refresh();
      toast.show({ message: `#${tag.name} 已拆开，重新成为独立的标签` });
    } catch (failure) { fail(failure, "没能拆开。"); }
  }

  const chosen = checked.map(id => byId.get(id)).filter((tag): tag is Term => !!tag && !tag.mergedInto);
  const views: [View, string, number][] = [["all", "全部", tags.length], ["unused", "未使用", tags.filter(tag => !tag.references).length], ["once", "只用过一次", tags.filter(tag => tag.count === 1).length], ["duplicates", "可能重复", groups.length], ["merged", "已合并", merged.length]];
  const header = (key: Sort["key"], label: string, numeric = false, wide = false) => <th scope="col" className={[numeric && "lk-num", wide && "lk-wide"].filter(Boolean).join(" ") || undefined} aria-sort={sort.key === key ? (sort.desc ? "descending" : "ascending") : undefined}>
    <button type="button" className="lk-sort" onClick={() => setSort(value => ({ key, desc: value.key === key ? !value.desc : key !== "name" && key !== "slug" }))}>{label}{sort.key === key && <span aria-hidden="true">{sort.desc ? " ↓" : " ↑"}</span>}</button>
  </th>;

  return <TaxonomyLayout tab="tags">
    <div className="lk-taxonomy-toolbar">
      <div className="lk-segments" role="group" aria-label="标签视图">{views.filter(([value, , count]) => value === "all" || count > 0 || view === value).map(([value, label, count]) => <button key={value} type="button" aria-pressed={view === value} onClick={() => { setView(value); setChecked([]); }}>{label}<span>{count}</span></button>)}</div>
      <label className="lk-taxonomy-search">
        <span className="sr-only">搜索标签</span>
        <input id="tag-search" type="search" placeholder="搜索名称或拼音" value={keyword} onChange={event => setKeyword(event.target.value)} />
      </label>
      {chosen.length > 0 && <span className="lk-bulk" role="group" aria-label="选中的标签">
        <span>已选 {chosen.length} 个</span>
        <button type="button" className="lk-quiet-button" onClick={() => setMergeSources(chosen)}>合并到…</button>
        <button type="button" className="lk-quiet-button lk-danger" disabled={chosen.some(tag => tag.references > 0)} title={chosen.some(tag => tag.references > 0) ? "只能删除从没用过的标签" : undefined} onClick={() => void remove(chosen.map(tag => tag.id))}>删除</button>
      </span>}
      {view === "unused" && shown.length > 0 && !chosen.length && <button type="button" className="lk-quiet-button lk-danger" onClick={() => void remove(shown.map(tag => tag.id))}>全部删除</button>}
    </div>

    {view === "duplicates" ? visibleGroups.length
      ? <div className="lk-duplicate-groups">
        {visibleGroups.map(group => <section key={group[0].id} className="lk-duplicate-group" aria-label={`可能重复：${group.map(tag => `#${tag.name}`).join("、")}`}>
          <div className="lk-duplicate-names">
            {group.map(tag => <span key={tag.id}><b>#{tag.name}</b><small>{tag.count} 篇</small></span>)}
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void merge(group.slice(1).map(tag => tag.id), group[0])}>合并到 #{group[0].name}</button>
        </section>)}
      </div>
      : <p className="lk-taxonomy-empty">{keyword.trim() ? "没有匹配的重复标签。" : "没有看起来重复的标签。"}</p>
      : shown.length
        ? <table className="lk-table lk-tag-table">
          <thead><tr>
            {view !== "merged" && <th scope="col" className="lk-check"><input type="checkbox" aria-label="全选" checked={shown.length > 0 && shown.every(tag => checked.includes(tag.id))} onChange={event => setChecked(event.target.checked ? shown.map(tag => tag.id) : [])} /></th>}
            {header("name", "名称")}{header("slug", "网址名", false, true)}
            {view === "merged" ? <th scope="col">合并到</th> : <>{header("publicCount", "公开文章", true, true)}{header("count", "在用", true)}{header("lastUsedAt", "最近使用", false, true)}</>}
            <th scope="col"><span className="sr-only">操作</span></th>
          </tr></thead>
          <tbody>{shown.map(tag => <TagRow key={tag.id} tag={tag} view={view} byId={byId} checked={checked.includes(tag.id)}
            onCheck={next => setChecked(value => next ? [...value, tag.id] : value.filter(id => id !== tag.id))}
            canMerge={tags.some(other => other.id !== tag.id)}
            change={values => change(tag, values)} onMerge={() => setMergeSources([tag])} onRemove={() => void remove([tag.id])} onUnmerge={() => void unmerge(tag)} />)}</tbody>
        </table>
        : <p className="lk-taxonomy-empty">{keyword ? "没有匹配的标签。" : view === "unused" ? "所有标签都有文章在用。" : view === "merged" ? "还没有合并过标签。" : "还没有标签。在文章标题下的标签位置直接输入就能建。"}</p>}

    <MergeDialog open={mergeSources.length > 0} kind="tag" sources={mergeSources} targets={tags.filter(tag => !mergeSources.some(source => source.id === tag.id))}
      busy={mergeBusy} onClose={() => setMergeSources([])} onConfirm={async target => { if (mergeSources.length) await merge(mergeSources.map(item => item.id), target); }} />
  </TaxonomyLayout>;
}

function TagRow({ tag, view, byId, checked, onCheck, canMerge, change, onMerge, onRemove, onUnmerge }: {
  tag: Term; view: View; byId: Map<string, Term>; checked: boolean; onCheck: (checked: boolean) => void; canMerge: boolean;
  change: (values: { name?: string; slug?: string }) => Promise<boolean>; onMerge: () => void; onRemove: () => void; onUnmerge: () => void;
}) {
  const [renaming, setRenaming] = useState(false);
  const [slugging, setSlugging] = useState(false);
  const actions = tag.mergedInto
    ? <Menu label={`#${tag.name}`} items={[
      { kind: "link", label: "查看文章", href: `/admin/posts?tag=${encodeURIComponent(tag.slug)}` },
      { kind: "separator" },
      { label: "拆开", onSelect: onUnmerge }
    ]} trigger={<button type="button" className="lk-icon-button" aria-label={`#${tag.name} 的操作`}><Icon name="more" /></button>} />
    : <Menu label={`#${tag.name}`} items={[
      { label: "改名", onSelect: () => setRenaming(true) },
      { label: "改网址名", disabled: tag.publicCount > 0, hint: tag.publicCount ? "已固定" : undefined, onSelect: () => setSlugging(true) },
      { kind: "link", label: "查看文章", href: `/admin/posts?tag=${encodeURIComponent(tag.slug)}` },
      { kind: "separator" },
      { label: "合并到…", disabled: !canMerge, onSelect: onMerge },
      { kind: "separator" },
      { label: tag.references ? "删除（在用）" : "删除", tone: "danger", disabled: tag.references > 0, onSelect: onRemove }
    ]} trigger={<button type="button" className="lk-icon-button" aria-label={`#${tag.name} 的操作`}><Icon name="more" /></button>} />;
  return <tr data-item={`tag:${tag.id}`}>
    {view !== "merged" && <td className="lk-check">{!tag.mergedInto && <input type="checkbox" aria-label={`选中 #${tag.name}`} checked={checked} onChange={event => onCheck(event.target.checked)} />}</td>}
    <td className="lk-cell-title">{tag.mergedInto
      ? <span className="lk-tag-name"><span className="lk-tag-hash" aria-hidden="true">#</span>{tag.name}</span>
      : renaming
        ? <TaxonomyField label="标签名称" initial={tag.name} done={async value => { if (value && value !== tag.name && !await change({ name: value })) return; setRenaming(false); }} />
        : <button type="button" className="lk-cell-edit" onClick={() => setRenaming(true)} title="点击改名"><span className="lk-tag-hash" aria-hidden="true">#</span>{tag.name}</button>}</td>
    <td className="lk-date lk-wide">{slugging
      ? <TaxonomyField label="标签网址名" mono initial={tag.slug} done={async value => { if (value && value !== tag.slug && !await change({ slug: value })) return; setSlugging(false); }} />
      : <button type="button" className="lk-cell-edit mono" disabled={tag.publicCount > 0 || !!tag.mergedInto} title={tag.publicCount > 0 ? "已有公开文章在用" : "点击修改网址名"} onClick={() => setSlugging(true)}>{tag.slug}</button>}</td>
    {view === "merged"
      ? <td>{byId.get(tag.mergedInto!) ? `#${byId.get(tag.mergedInto!)!.name}` : "—"}</td>
      : <>
        <td className="lk-num lk-wide">{tag.publicCount}</td>
        <td className="lk-num">{tag.count ? tag.count : <span className="lk-none">{tag.references ? "历史" : "0"}</span>}</td>
        <td className="lk-date lk-wide">{tag.lastUsedAt ? shortDate(tag.lastUsedAt) : <span className="lk-none">—</span>}</td>
      </>}
    <td className="lk-row-tools">{actions}</td>
  </tr>;
}
