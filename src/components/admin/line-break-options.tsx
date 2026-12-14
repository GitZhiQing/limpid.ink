"use client";

import { useId } from "react";
import type { LineBreaks } from "@/lib/management";

export const lineBreakLabel = "严格换行";

export function LineBreakOptions({ value, onChange, disabled }: {
  value: LineBreaks; onChange: (next: LineBreaks) => void; disabled: boolean;
}) {
  const helpId = useId();
  return <label className="lk-break-options">
    <span>{lineBreakLabel}<small id={helpId}>开启后，单个换行视为空格，空行分段。</small></span>
    <input type="checkbox" role="switch" className="lk-switch" aria-label={lineBreakLabel} aria-describedby={helpId}
      checked={value === "strict"} disabled={disabled} onChange={event => onChange(event.target.checked ? "strict" : "preserve")} />
  </label>;
}
