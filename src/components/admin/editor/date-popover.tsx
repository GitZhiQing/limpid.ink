"use client";

import { useState } from "react";
import { Popover } from "../ui/popover";
import { fullDay } from "@/lib/admin-format";
import { Icon } from "../../icon";

/* Before first publication this is an optional date, not a publication status. */

function local(value: string | null) {
  if (!value) return "";
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(value)).replace(" ", "T");
}

export function DatePopover({ firstPublishedAt, publishedAt, disabled, onChange }: {
  firstPublishedAt: string | null; publishedAt: string | null; disabled?: boolean; onChange: (value: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  if (firstPublishedAt) return <span className="lk-meta-date" title={`首次发布于 ${local(firstPublishedAt).replace("T", " ")}（北京时间）`}><Icon name="calendar" /><time dateTime={firstPublishedAt}>{fullDay(firstPublishedAt)}</time></span>;
  return <Popover open={open} onOpenChange={setOpen} label="发布时间" trigger={<button type="button" className="lk-meta-button lk-meta-date" disabled={disabled} aria-label={publishedAt ? `发布时间：${local(publishedAt).replace("T", " ")}` : "发布时间"} title={publishedAt ? `发布时间：${local(publishedAt).replace("T", " ")}` : "设置发布时间，默认使用发布时刻"}>
    <Icon name="calendar" />{publishedAt ? <time dateTime={publishedAt}>{fullDay(publishedAt)}</time> : <span><span className="lk-meta-wide">发布</span>时间</span>}
  </button>}>
    <label className="lk-date-field"><span>发布时间（北京时间）</span>
      <input type="datetime-local" value={local(publishedAt)} onChange={event => {
        const value = event.target.value;
        if (!value) { onChange(null); return; }
        const instant = new Date(`${value.length === 16 ? `${value}:00` : value}+08:00`);
        if (!Number.isNaN(instant.getTime())) onChange(instant.toISOString());
      }} />
    </label>
    <p className="lk-pop-note">{publishedAt ? <button type="button" className="lk-link-button" onClick={() => { onChange(null); setOpen(false); }}>清空</button> : "留空则用发布那一刻"}</p>
  </Popover>;
}
