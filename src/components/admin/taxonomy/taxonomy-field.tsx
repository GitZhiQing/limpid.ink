"use client";

import { useState } from "react";

/** Inline name or address field: Enter keeps it, Esc or leaving without a change puts it back. */
export function TaxonomyField({ label, initial, mono, done }: { label: string; initial: string; mono?: boolean; done: (value: string) => void | Promise<void> }) {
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
