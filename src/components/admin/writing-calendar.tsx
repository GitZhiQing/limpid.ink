"use client";

import { useEffect, useRef, useState } from "react";

type Day = { day: string; posts: number; notes: number };
const filters = [["all", "全部"], ["posts", "文章"], ["notes", "小记"]] as const;
export function WritingCalendar({ days }: { days: Day[] }) {
  const [kind, setKind] = useState<typeof filters[number][0]>("all");
  const [selected, setSelected] = useState(days.length - 1);
  const viewport = useRef<HTMLDivElement>(null);
  useEffect(() => { if (viewport.current) viewport.current.scrollLeft = viewport.current.scrollWidth; }, []);
  const offset = (new Date(days[0].day).getUTCDay() + 6) % 7;
  const weeks = Math.ceil((offset + days.length) / 7);
  const values = days.map(item => kind === "all" ? item.posts + item.notes : item[kind]);
  let current = 0, longest = 0;
  for (const count of values) { current = count ? current + 1 : 0; longest = Math.max(current, longest); }
  const describe = (item: Day) => `${item.day} · 文章 ${item.posts} 篇 · 小记 ${item.notes} 条`;
  return <section className="lk-data-section">
    <div className="lk-calendar-head"><h2>写作活跃度</h2>
      <div className="lk-segments" role="group" aria-label="写作类型">{filters.map(([value, label]) => <button type="button" key={value} aria-pressed={kind === value} onClick={() => setKind(value)}>{label}</button>)}</div>
    </div>
    <div ref={viewport} className="lk-calendar-scroll">
      <div className="lk-calendar" style={{ gridTemplateColumns: `22px repeat(${weeks}, minmax(0, 1fr))` }}>
        {["一", "三", "五", "日"].map((label, i) => <span key={label} style={{ gridColumn: 1, gridRow: i * 2 + 2 }}>{label}</span>)}
        {days.map((item, index) => {
          const column = Math.floor((index + offset) / 7) + 2;
          return <button key={item.day} type="button" title={describe(item)} aria-label={describe(item)} tabIndex={selected === index ? 0 : -1}
            data-level={Math.min(4, values[index])} style={{ gridColumn: column, gridRow: (index + offset) % 7 + 2 }}
            onClick={() => setSelected(index)} onFocus={() => setSelected(index)} onKeyDown={event => {
              const step = new Map([["ArrowUp", -1], ["ArrowDown", 1], ["ArrowLeft", -7], ["ArrowRight", 7]]).get(event.key);
              if (step) { event.preventDefault(); viewport.current?.querySelectorAll("button")[index + step]?.focus(); }
            }} />;
        })}
        {days.map((item, index) => item.day.endsWith("-01") && index < days.length - 10 && <span key={item.day} style={{ gridRow: 1, gridColumn: Math.floor((index + offset) / 7) + 2 }}>{Number(item.day.slice(5, 7))}月</span>)}
      </div>
    </div>
    <div className="lk-calendar-foot"><span>近一年活跃 <b>{values.filter(Boolean).length}</b> 天　最长连续 <b>{longest}</b> 天　当前连续 <b>{current}</b> 天</span>
      <span className="lk-legend">少{[0, 1, 2, 3, 4].map(level => <i key={level} data-level={level} />)}多</span>
    </div>
    <p aria-live="polite">{describe(days[selected])}</p>
    <details><summary>如何计算？</summary>按北京时间统计当天改过标题或正文的文章、新建的小记，同一篇每天只计一次。不含空草稿与回收站。颜色从浅至深对应 0、1、2、3、4 条及以上。</details>
  </section>;
}
