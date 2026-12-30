"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api-client";
import { shortDate } from "@/lib/date-format";
import { Icon } from "../icon";
import type { TaxonomyUsage } from "@/lib/management";
import type { WithUndo } from "@/lib/undo";
import { likelyDuplicates, live, matchTerm, type TaxonomyOverview, type Term } from "@/lib/taxonomy";
import { useToast } from "./ui/toast";
import { Menu } from "./ui/popover";
import { PaneHead, PaneSection, SplitView, useSelection } from "./ui/detail-pane";
import { taxonomyKey, useTaxonomy } from "./editor/taxonomy-state";

/* The tag table. Tags pile up as they are typed, so this is where they get tidied: sort by
   any column, rename in place, change the address while no public article uses it, merge several
   into one (with undo), delete the unused, and look at groups that are likely the same tag. Merged
   tags stay listed under "已合并", where they can be split off again. */

type View = "all" | "unused" | "once" | "duplicates" | "merged";
type Sort = { key: "name" | "slug" | "publicCount" | "count" | "lastUsedAt"; desc: boolean };

export function TagsWorkspace({ initial, initialItem }: { initial: TaxonomyOverview; initialItem: string | null }) {
  const client = useQueryClient();
  const toast = useToast();
  const taxonomy = useTaxonomy(initial);
  const all = taxonomy.data?.tags ?? [];
  const tags = live(all);
  const [view, setView] = useState<View>("all");
  const [manage, setManage] = useState(false);
  const [sort, setSort] = useState<Sort>({ key: "count", desc: true });
  const [keyword, setKeyword] = useState("");
  const [checked, setChecked] = useState<string[]>([]);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [slugging, setSlugging] = useState<string | null>(null);
  const groups = useMemo(() => likelyDuplicates(tags), [tags]);
  const merged = all.filter(tag => tag.mergedInto);
  const byId = new Map(all.map(tag => [tag.id, tag]));
  const source = view === "merged" ? merged : view === "unused" ? tags.filter(tag => !tag.references) : view === "once" ? tags.filter(tag => tag.count === 1) : view === "duplicates" ? groups.flat() : tags;
  const shown = source
    .filter(tag => !keyword.trim() || matchTerm(tag, keyword) > 0)
    .sort((a, b) => {
      const direction = sort.desc ? -1 : 1;
      const value = (tag: Term) => sort.key === "lastUsedAt" ? tag.lastUsedAt ?? "" : tag[sort.key];
      const left = value(a), right = value(b);
      return (typeof left === "number" && typeof right === "number" ? left - right : String(left).localeCompare(String(right), "zh-CN")) * direction || a.name.localeCompare(b.name, "zh-CN");
    });
  const selection = useSelection(initialItem, shown.map(tag => `tag:${tag.id}`));
  const open = selection.open?.startsWith("tag:") ? byId.get(selection.open.slice(4)) ?? null : null;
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
    try {
      const result = await apiRequest<WithUndo<object>>("/api/admin/taxonomy", { method: "POST", body: JSON.stringify({ action: "merge", kind: "tag", ids, into: into.id }) });
      setChecked([]); await refresh();
      toast.show({ message: `已把 ${ids.length} 个标签合并到 #${into.name}`, undo: result.undo, after: refresh });
    } catch (failure) { fail(failure, "没能合并。"); }
  }
  async function remove(ids: string[]) {
    try {
      const result = await apiRequest<WithUndo<object>>("/api/admin/taxonomy", { method: "POST", body: JSON.stringify({ action: "delete", kind: "tag", ids }) });
      setChecked([]); selection.close(); await refresh();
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
  const mergeTargets = tags.filter(tag => !checked.includes(tag.id)).sort((a, b) => b.count - a.count).slice(0, 12);
  const views: [View, string, number][] = [["all", "全部", tags.length], ["unused", "未使用", tags.filter(tag => !tag.references).length], ["once", "只用过一次", tags.filter(tag => tag.count === 1).length], ["duplicates", "可能重复", groups.length], ["merged", "已合并", merged.length]];
  // Narrow screens keep the name, the count in use and the actions; the rest is in the detail pane.
  const header = (key: Sort["key"], label: string, numeric = false, wide = false) => <th scope="col" className={[numeric && "lk-num", wide && "lk-wide"].filter(Boolean).join(" ") || undefined} aria-sort={sort.key === key ? (sort.desc ? "descending" : "ascending") : undefined}>
    <button type="button" className="lk-sort" onClick={() => setSort(value => ({ key, desc: value.key === key ? !value.desc : key !== "name" && key !== "slug" }))}>{label}{sort.key === key && <span aria-hidden="true">{sort.desc ? " ↓" : " ↑"}</span>}</button>
  </th>;

  const list = <>
    <header className="lk-page-head">
      <h1>标签</h1>
      <button type="button" className="lk-quiet-button" aria-pressed={manage} onClick={() => { setManage(!manage); setChecked([]); setView("all"); selection.close(); }}>{manage ? "返回标签墙" : "管理标签"}</button>
      <div className="lk-segments" role="group" aria-label="筛选">{views.filter(([value, , count]) => value === "all" || count > 0 || view === value).map(([value, label, count]) => <button key={value} type="button" aria-pressed={view === value} onClick={() => { setView(value); setChecked([]); }}>{label}<span>{count}</span></button>)}</div>
    </header>
    {view !== "merged" && view !== "duplicates" && groups.length > 0 && <section className="lk-duplicates" aria-label="可能重复">
      {groups.slice(0, 3).map(group => <p key={group[0].id}>
        <span>可能重复：{group.map((tag, index) => <span key={tag.id}>{index > 0 && "和"}<b>#{tag.name}</b>（{tag.count} 篇）</span>)}</span>
        <button type="button" className="lk-quiet-button" onClick={() => void merge(group.slice(1).map(tag => tag.id), group[0])}>合并到 #{group[0].name}</button>
      </p>)}
      {groups.length > 3 && <button type="button" className="lk-link-button" onClick={() => setView("duplicates")}>还有 {groups.length - 3} 组</button>}
    </section>}
    <div className="lk-table-tools">
      <label className="sr-only" htmlFor="tag-search">搜索标签</label>
      <input id="tag-search" type="search" placeholder="搜索名称或拼音" value={keyword} onChange={event => setKeyword(event.target.value)} />
      {chosen.length > 0 && <span className="lk-bulk" role="group" aria-label="选中的标签">
        <span>已选 {chosen.length} 个</span>
        <Menu label="合并到" align="start" items={mergeTargets.length ? mergeTargets.map(tag => ({ label: `#${tag.name}`, hint: String(tag.count), onSelect: () => void merge(chosen.map(item => item.id), tag) })) : [{ kind: "label", label: "没有可合并到的标签" }]}
          trigger={<button type="button" className="lk-quiet-button">合并到…</button>} />
        {chosen.length > 1 && <button type="button" className="lk-quiet-button" onClick={() => void merge(chosen.slice(1).map(tag => tag.id), chosen[0])}>合并到 #{chosen[0].name}</button>}
        <button type="button" className="lk-quiet-button lk-danger" disabled={chosen.some(tag => tag.references > 0)} title={chosen.some(tag => tag.references > 0) ? "只能删除从没用过的标签" : undefined} onClick={() => void remove(chosen.map(tag => tag.id))}>删除</button>
      </span>}
      {view === "unused" && shown.length > 0 && !chosen.length && <button type="button" className="lk-quiet-button lk-danger" onClick={() => void remove(shown.map(tag => tag.id))}>全部删除</button>}
    </div>
    {shown.length && !manage && view !== "merged" && view !== "duplicates" ? <div className="lk-tag-wall">
      {([ ["常用", shown.filter(t => t.count >= 4)], ["偶尔使用", shown.filter(t => t.count > 0 && t.count < 4)], ["当前未用", shown.filter(t => !t.count)] ] as const).map(([name, terms]) => terms.length > 0 && <section key={name}>
        <h2>{name}<small>{terms.length}</small></h2>
        <div>{terms.map(tag => <span key={tag.id} {...selection.row(`tag:${tag.id}`)}>
          <button type="button" data-item-trigger="" aria-pressed={open?.id === tag.id} onClick={() => selection.show(`tag:${tag.id}`)}><span aria-hidden="true">#</span>{tag.name}<small>{tag.count}</small></button>
        </span>)}</div>
      </section>)}
    </div> : shown.length ? <table className="lk-table lk-tag-table">
      <thead><tr>
        <th scope="col" className="lk-check">{view !== "merged" && <input type="checkbox" aria-label="全选" checked={shown.length > 0 && shown.every(tag => checked.includes(tag.id))} onChange={event => setChecked(event.target.checked ? shown.map(tag => tag.id) : [])} />}</th>
        {header("name", "名称")}{header("slug", "网址名", false, true)}
        {view === "merged" ? <th scope="col">合并到</th> : <>{header("publicCount", "公开文章", true, true)}{header("count", "在用", true)}{header("lastUsedAt", "最近使用", false, true)}</>}
        <th scope="col"><span className="sr-only">操作</span></th>
      </tr></thead>
      <tbody>{shown.map(tag => <tr key={tag.id} {...selection.row(`tag:${tag.id}`)}>
        <td className="lk-check">{!tag.mergedInto && <input type="checkbox" aria-label={`选中 #${tag.name}`} checked={checked.includes(tag.id)} onChange={event => setChecked(value => event.target.checked ? [...value, tag.id] : value.filter(id => id !== tag.id))} />}</td>
        <td className="lk-cell-title">{renaming === tag.id
          ? <CellField label="标签名称" initial={tag.name} done={async value => { if (value && value !== tag.name && !await change(tag, { name: value })) return; setRenaming(null); }} />
          : <button type="button" className="lk-cell-edit" data-item-trigger="" onClick={() => tag.mergedInto ? selection.show(`tag:${tag.id}`) : setRenaming(tag.id)} title={tag.mergedInto ? undefined : "点击改名"}><span className="lk-tag-hash" aria-hidden="true">#</span>{tag.name}</button>}</td>
        <td className="lk-date lk-wide">{slugging === tag.id
          ? <CellField label="标签网址名" mono initial={tag.slug} done={async value => { if (value && value !== tag.slug && !await change(tag, { slug: value })) return; setSlugging(null); }} />
          : <button type="button" className="lk-cell-edit mono" disabled={tag.publicCount > 0 || !!tag.mergedInto} title={tag.publicCount > 0 ? "已有公开文章在用" : "点击修改网址名"} onClick={() => setSlugging(tag.id)}>{tag.slug}</button>}</td>
        {view === "merged"
          ? <td>{byId.get(tag.mergedInto!) ? `#${byId.get(tag.mergedInto!)!.name}` : "—"}</td>
          : <>
            <td className="lk-num lk-wide">{tag.publicCount ? <Link href={`/archive?tag=${encodeURIComponent(tag.slug)}`} target="_blank" rel="noopener">{tag.publicCount}</Link> : <span className="lk-none">0</span>}</td>
            <td className="lk-num">{tag.count ? <Link href={`/admin/posts?tag=${encodeURIComponent(tag.slug)}`}>{tag.count}</Link> : <span className="lk-none">{tag.references ? "历史" : "0"}</span>}</td>
            <td className="lk-date lk-wide">{tag.lastUsedAt ? shortDate(tag.lastUsedAt) : <span className="lk-none">—</span>}</td>
          </>}
        <td className="lk-row-tools">{tag.mergedInto
          ? <button type="button" className="lk-quiet-button" onClick={() => void unmerge(tag)}>拆开</button>
          : <Menu label={`#${tag.name}`} items={[
            { label: "改名", onSelect: () => setRenaming(tag.id) },
            { label: "改网址名", disabled: tag.publicCount > 0, hint: tag.publicCount ? "已固定" : undefined, onSelect: () => setSlugging(tag.id) },
            { label: "在用的文章", onSelect: () => selection.show(`tag:${tag.id}`) },
            { kind: "separator" },
            ...mergeTargets.filter(target => target.id !== tag.id).slice(0, 8).map(target => ({ label: `合并到 #${target.name}`, onSelect: () => void merge([tag.id], target) })),
            { kind: "separator" },
            { label: tag.references ? "删除（在用）" : "删除", tone: "danger", disabled: tag.references > 0, onSelect: () => void remove([tag.id]) }
          ]} trigger={<button type="button" className="lk-icon-button" aria-label={`#${tag.name} 的操作`}><Icon name="more" /></button>} />}</td>
      </tr>)}</tbody>
    </table> : <p className="lk-trash-empty">{keyword ? "没有匹配的标签。" : view === "unused" ? "所有标签都有文章在用。" : view === "duplicates" ? "没有看起来重复的标签。" : view === "merged" ? "还没有合并过标签。" : "还没有标签。在文章标题下的标签位置直接输入就能建。"}</p>}
  </>;

  return <section className="management-workspace lk-tags-page">
    <SplitView selection={selection} list={list} label={open ? `#${open.name} 在用的文章` : undefined}>
      {open && <TagUsage key={open.id} tag={open} target={open.mergedInto ? byId.get(open.mergedInto) ?? null : null} />}
    </SplitView>
  </section>;
}

function TagUsage({ tag, target }: { tag: Term; target: Term | null }) {
  const used = useQuery({ queryKey: ["taxonomy", "usage", "tag", tag.id, tag.version], queryFn: () => apiRequest<{ items: TaxonomyUsage[] }>(`/api/admin/taxonomy/${tag.id}?kind=tag`) });
  return <>
    <PaneHead eyebrow={target ? `已合并到 #${target.name}` : "标签"} title={<><span className="lk-tag-hash" aria-hidden="true">#</span>{tag.name}</>} sub={`/archive?tag=${tag.slug}`} />
    {!target && <Link className="lk-nav" href={`/admin/posts?tag=${encodeURIComponent(tag.slug)}`}>在文章页筛选<Icon name="next" /></Link>}
    <PaneSection title="在用的文章" aside={tag.references ? `${tag.references} 个文章版本` : undefined}>
      {used.isPending && <p role="status">正在读取…</p>}
      {used.error && <p className="error" role="alert">{used.error.message}</p>}
      {used.data && (used.data.items.length
        ? <ul className="plain-list">{used.data.items.map(entry => <li key={entry.id}><span className="list-label">{entry.scope}</span><Link href={entry.scope === "回收站" ? "/admin/trash" : `/admin/posts/${entry.id}`}>{entry.title}</Link></li>)}</ul>
        : <p>没有任何文章（包括草稿和历史版本）用到它。</p>)}
    </PaneSection>
  </>;
}

function CellField({ label, initial, mono, done }: { label: string; initial: string; mono?: boolean; done: (value: string) => void | Promise<void> }) {
  const [value, setValue] = useState(initial);
  let finished = false;
  const finish = (next: string) => { if (finished) return; finished = true; void done(next.trim()); };
  return <input autoFocus aria-label={label} className={`lk-cell-input${mono ? " mono" : ""}`} value={value} maxLength={mono ? 100 : 40} spellCheck={false}
    onFocus={event => event.currentTarget.select()}
    onChange={event => setValue(mono ? event.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, "-") : event.target.value)}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      if (event.key === "Enter") { event.preventDefault(); finish(value); }
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); finish(""); }
    }}
    onBlur={() => finish(value === initial ? "" : value)} />;
}
