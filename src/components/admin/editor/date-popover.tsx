"use client";

import { useState } from "react";
import { Popover } from "../ui/popover";
import { dateTimeInput, fullDay, parseDateTimeInput } from "@/lib/date-format";
import { Icon } from "../../icon";

/* Before first publication this is an optional date, not a publication status. */

export function DatePopover({ firstPublishedAt, publishedAt, disabled, onChange }: {
  firstPublishedAt: string | null; publishedAt: string | null; disabled?: boolean; onChange: (value: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  if (firstPublishedAt) return <span className="lk-meta-date" title={`首次发布于 ${dateTimeInput(firstPublishedAt).replace("T", " ")}（北京时间）`}><Icon name="calendar" /><time dateTime={firstPublishedAt}>{fullDay(firstPublishedAt)}</time></span>;
  const value = dateTimeInput(publishedAt);
  const label = value ? `发布时间：${value.replace("T", " ")}` : "发布时间";
  return <Popover open={open} onOpenChange={setOpen} label="发布时间" trigger={<button type="button" className="lk-meta-button lk-meta-date" disabled={disabled} aria-label={label} title={value ? label : "设置发布时间，默认使用发布时刻"}>
    <Icon name="calendar" />{publishedAt ? <time dateTime={publishedAt}>{fullDay(publishedAt)}</time> : <span><span className="lk-meta-wide">发布</span>时间</span>}
  </button>}>
    <label className="lk-date-field"><span>发布时间（北京时间）</span>
      <input type="datetime-local" value={value} onChange={event => {
        const input = event.target.value;
        const instant = parseDateTimeInput(input);
        if (!input || instant) onChange(instant);
      }} />
    </label>
    <p className="lk-pop-note">{publishedAt ? <button type="button" className="lk-link-button" onClick={() => { onChange(null); setOpen(false); }}>清空</button> : "留空则用发布那一刻"}</p>
  </Popover>;
}
