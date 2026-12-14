"use client";

import { useState } from "react";

// Only rows in the visible scope are actionable. A new version never inherits a check.
export function useBulkSelection<T>(items: T[], key: (item: T) => string) {
  const [keys, setKeys] = useState<Set<string> | null>(null);
  const checked = (item: T) => keys?.has(key(item)) ?? false;
  const selected = items.filter(checked);
  const all = items.length > 0 && selected.length === items.length;
  function toggle(item: T) {
    const next = new Set(keys), id = key(item);
    if (next.has(id)) next.delete(id); else next.add(id);
    setKeys(next);
  }
  return {
    active: keys !== null, selected, all, checked, toggle,
    start: () => setKeys(new Set()), close: () => setKeys(null),
    toggleAll: () => setKeys(new Set(all ? [] : items.map(key)))
  };
}

export function BulkBar({ selection, available, label, busy, action, onAction }: {
  selection: { selected: unknown[]; all: boolean; toggleAll: () => void };
  available: number; label: string; busy: boolean; action: string; onAction: () => void;
}) {
  return <div className="lk-bulk-bar" role="group" aria-label="批量操作">
    <label><input type="checkbox" checked={selection.all} ref={el => { if (el) el.indeterminate = !selection.all && !!selection.selected.length; }}
      onChange={selection.toggleAll} disabled={busy || !available} />{label}</label>
    <span role="status">已选 {selection.selected.length} 项</span>
    <button type="button" className="btn btn-sm btn-danger" disabled={busy || !selection.selected.length} onClick={onAction}>{action}</button>
  </div>;
}
