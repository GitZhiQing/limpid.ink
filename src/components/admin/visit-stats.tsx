"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { VisitStats } from "@/server/visit-stats";
import { Icon } from "@/components/icon";

type Day = VisitStats["days"][number];
const count = (n: number) => n.toLocaleString("zh-CN");
const date = (day: string) => day.replaceAll("-", ".");
const describe = (d: Day) => `${date(d.day)} · ${d.total === null ? "未统计" : `全站 ${count(d.total)} 次 · 文章 ${count(d.articles)} 次`}`;

export function WebsiteVisits({ stats }: { stats: VisitStats }) {
  const [span, setSpan] = useState<7 | 30>(30);
  const settings = <Link className="lk-nav" href="/admin/settings/site#views">前往设置<Icon name="next" /></Link>;
  return <section className="lk-data-section lk-visits" aria-labelledby="visits-title">
    <div className="lk-calendar-head"><h2 id="visits-title">网站访问</h2>
      {stats.started && <div className="lk-segments" role="group" aria-label="统计范围">
        {([7, 30] as const).map(n => <button type="button" key={n} aria-pressed={n === span} onClick={() => setSpan(n)}>近 {n} 天</button>)}
      </div>}
    </div>
    {!stats.started ? <p>尚未开启网站访问统计。开启后可查看浏览量和热门文章。{settings}</p> : <>
      <p>{!stats.enabled && "统计已关闭，保留历史数据。"}自 {date(stats.started)} 起统计，按北京时间计算。{!stats.enabled && settings}</p>
      <VisitTrend key={span} days={stats.days.slice(-span)} popular={stats.popular[span]} />
      <details><summary>如何计算？</summary>读者打开或刷新一个公开页面，显示后计一次。全站包含首页、归档、文章、小记和关于页，文章页仅指文章正文。作者登录后的访问单独记为“作者访问”，不计入上方统计和热门文章；退出登录后按读者计算。不含预加载、站内筛选和加载更多。禁用脚本或拦截请求可能少计。只保存每日汇总，不识别读者。启停当天仅统计开启时段，今天截至本次加载。热门文章仅列当前公开的前五篇。</details>
    </>}
  </section>;
}

function VisitTrend({ days, popular }: { days: Day[]; popular: Day["popular"] }) {
  const [selected, select] = useState<Day | null>(null);
  const [preview, show] = useState<Day | null>(null);
  const [tab, setTab] = useState(days.length - 1);
  const viewport = useRef<HTMLDivElement>(null);
  useEffect(() => { if (viewport.current) viewport.current.scrollLeft = viewport.current.scrollWidth; }, []);
  const measured = days.filter(d => d.total !== null);
  if (!measured.length) return <p>这段时间没有开启访问统计。</p>;
  const total = measured.reduce((n, d) => n + (d.total ?? 0), 0);
  const articles = measured.reduce((n, d) => n + d.articles, 0);
  const owner = measured.reduce((n, d) => n + (d.owner ?? 0), 0);
  const peak = measured.reduce((a, b) => (b.total ?? 0) >= (a.total ?? 0) ? b : a);
  const current = preview ?? selected;
  const list = selected ? selected.popular : popular;
  return <>
    <dl className="lk-visit-totals">
      <div><dt>全站浏览量</dt><dd>{count(total)}</dd></div>
      <div><dt>文章页浏览量</dt><dd>{count(articles)}</dd></div>
      <div><dt>单日最高{peak.total ? ` · ${date(peak.day).slice(5)}` : ""}</dt><dd>{count(peak.total ?? 0)}</dd></div>
    </dl>
    <p className="lk-visit-owner" title="作者登录后的访问，不计入上方统计"><span>作者访问</span><strong>{count(owner)} 次</strong></p>
    <div className="lk-calendar-foot"><span>每日全站浏览量 · 已统计 {measured.length} 天</span>
      <small aria-live="polite">{current ? describe(current) : "选择一天查看热门文章"}</small>
    </div>
    <div className="lk-visit-scroll" ref={viewport}>
      <div className="lk-visit-bars" data-span={days.length} role="group" aria-label="每日浏览量，左右方向键移动，回车选择日期">
        {days.map((d, index) => <button type="button" key={d.day} tabIndex={index === tab ? 0 : -1}
          aria-label={describe(d)} aria-pressed={selected === d} data-empty={d.total === null || undefined}
          onMouseEnter={() => show(d)} onMouseLeave={() => show(null)} onFocus={() => { show(d); setTab(index); }} onBlur={() => show(null)}
          onClick={() => select(selected === d ? null : d)} onKeyDown={event => {
            if (event.key === "Escape") { select(null); return; }
            const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: days.length - 1 }[event.key];
            if (next === undefined) return;
            event.preventDefault();
            viewport.current?.querySelectorAll("button")[next]?.focus();
          }}>
          <i aria-hidden="true" style={{ height: `${100 * (d.total ?? 0) / (peak.total || 1)}%` }} />
          <span aria-hidden="true">{index === days.length - 1 ? "今天" : days.length === 7 || index % 4 === 0 && index < days.length - 2 ? date(d.day).slice(5) : ""}</span>
        </button>)}
      </div>
    </div>
    <div className="lk-calendar-foot"><h3 aria-live="polite">热门文章 <small>{selected ? date(selected.day) : `近 ${days.length} 天`}</small></h3>
      {selected && <button type="button" className="lk-nav" onClick={() => { select(null); viewport.current?.querySelectorAll("button")[tab]?.focus(); }}>查看整段时间</button>}
    </div>
    {list.length ? <ol className="lk-visit-ranking">{list.map((item, index) => <li key={item.slug}>
      <small aria-hidden="true">{index + 1}</small>
      <a className="lk-nav" href={`/posts/${item.slug}`} target="_blank" rel="noopener"><span>{item.title}</span><Icon name="external" className="external" /></a>
      <i aria-hidden="true" style={{ width: `${100 * item.views / list[0].views}%` }} />
      <span>{count(item.views)} 次</span>
    </li>)}</ol> : <p>{selected?.total === null ? "这一天未开启访问统计。" : "暂无公开文章的浏览记录。"}</p>}
  </>;
}
