"use client";

import { useState } from "react";
import { Popover } from "../ui/popover";
import { fullDay } from "@/lib/admin-format";

/* The date in the property line (plan 5.4). Published: the first publication date, read-only.
   Not yet: a faint "未发布"; the popover lets the owner give the publication time (Beijing time),
   which is used when publishing; empty means the moment of publishing. */

function local(value: string | null) {
  if (!value) return "";
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(value)).replace(" ", "T");
}

export function DatePopover({ firstPublishedAt, publishedAt, disabled, onChange }: {
  firstPublishedAt: string | null; publishedAt: string | null; disabled?: boolean; onChange: (value: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  if (firstPublishedAt) return <span className="lk-meta-date" title={`首次发布于 ${local(firstPublishedAt).replace("T", " ")}（北京时间）`}><time dateTime={firstPublishedAt}>{fullDay(firstPublishedAt)}</time></span>;
  return <Popover open={open} onOpenChange={setOpen} label="发布时间" trigger={<button type="button" className="lk-meta-button lk-meta-date" disabled={disabled} data-empty={!publishedAt || undefined}>{publishedAt ? <time dateTime={publishedAt}>{fullDay(publishedAt)}</time> : "未发布"}</button>}>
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
