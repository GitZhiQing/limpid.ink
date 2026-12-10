import type { DraftInput } from "./content";

export type LineEdit = { start: number; end: number; lines: string[] };
export type DiffPart = { kind: "equal" | "removed" | "added"; text: string };
export function lineEdits(before: string, after: string): LineEdit[] {
  if (before === after) return [];
  const a = before.split("\n"), b = after.split("\n");
  if (a.length * b.length > 1500000) {
    let start = 0, end = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start++;
    while (end < a.length - start && end < b.length - start && a[a.length - end - 1] === b[b.length - end - 1]) end++;
    return [{ start, end: a.length - end, lines: b.slice(start, b.length - end) }];
  }
  const width = b.length + 1, table = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) table[i * width + j] = a[i] === b[j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
  const edits: LineEdit[] = []; let i = 0, j = 0, pending: LineEdit | null = null;
  const flush = () => { if (pending) { edits.push(pending); pending = null; } };
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { flush(); i++; j++; }
    else {
      pending ??= { start: i, end: i, lines: [] };
      if (j < b.length && (i === a.length || table[i * width + j + 1] >= table[(i + 1) * width + j])) pending.lines.push(b[j++]);
      else { i++; pending.end = i; }
    }
  }
  flush(); return edits;
}
export function diffLines(before: string, after: string): DiffPart[] {
  const lines = before.split("\n"), parts: DiffPart[] = []; let cursor = 0;
  for (const edit of lineEdits(before, after)) {
    if (edit.start > cursor) parts.push({ kind: "equal", text: lines.slice(cursor, edit.start).join("\n") });
    if (edit.end > edit.start) parts.push({ kind: "removed", text: lines.slice(edit.start, edit.end).join("\n") });
    if (edit.lines.length) parts.push({ kind: "added", text: edit.lines.join("\n") }); cursor = edit.end;
  }
  if (cursor < lines.length) parts.push({ kind: "equal", text: lines.slice(cursor).join("\n") }); return parts;
}
export type MergePart = { id: number; kind: "text"; text: string; lines: string[] } | { id: number; kind: "conflict"; base: string; local: string; server: string; baseLines: string[]; localLines: string[]; serverLines: string[] };
export type MergePlan = { parts: MergePart[]; draft: DraftInput; fields: { key: Exclude<keyof DraftInput, "markdown">; base: unknown; local: unknown; server: unknown }[]; conflicts: number };
function apply(lines: string[], start: number, end: number, edits: LineEdit[]) {
  const result: string[] = []; let cursor = start;
  for (const edit of edits) { result.push(...lines.slice(cursor, edit.start), ...edit.lines); cursor = edit.end; }
  result.push(...lines.slice(cursor, end)); return result;
}
export function mergeDrafts(base: DraftInput, local: DraftInput, server: DraftInput): MergePlan {
  const lines = base.markdown.split("\n");
  const edits = [...lineEdits(base.markdown, local.markdown).map(edit => ({ ...edit, side: "local" as const })), ...lineEdits(base.markdown, server.markdown).map(edit => ({ ...edit, side: "server" as const }))].sort((a, b) => a.start - b.start || a.end - b.end);
  const parts: MergePart[] = []; let cursor = 0, index = 0;
  while (index < edits.length) {
    const group = [edits[index++]], start = group[0].start; let end = group[0].end;
    // Adjacent replacements are independent, but an insertion on the same boundary is
    // conservatively grouped. Ambiguous changes never get silently selected for the user.
    while (index < edits.length && (edits[index].start < end || edits[index].start === start || (edits[index].start === end && (edits[index].start === edits[index].end || group.some(edit => edit.start === edit.end && edit.start === end))))) { end = Math.max(end, edits[index].end); group.push(edits[index++]); }
    if (start > cursor) parts.push({ id: parts.length, kind: "text", text: lines.slice(cursor, start).join("\n"), lines: lines.slice(cursor, start) });
    const original = lines.slice(start, end), left = apply(lines, start, end, group.filter(edit => edit.side === "local")), right = apply(lines, start, end, group.filter(edit => edit.side === "server"));
    if (JSON.stringify(left) === JSON.stringify(right) || JSON.stringify(right) === JSON.stringify(original)) parts.push({ id: parts.length, kind: "text", text: left.join("\n"), lines: left });
    else if (JSON.stringify(left) === JSON.stringify(original)) parts.push({ id: parts.length, kind: "text", text: right.join("\n"), lines: right });
    else parts.push({ id: parts.length, kind: "conflict", base: original.join("\n"), local: left.join("\n"), server: right.join("\n"), baseLines: original, localLines: left, serverLines: right }); cursor = end;
  }
  if (cursor < lines.length) parts.push({ id: parts.length, kind: "text", text: lines.slice(cursor).join("\n"), lines: lines.slice(cursor) });
  const draft = { ...server }, fields: MergePlan["fields"] = [];
  for (const key of ["title", "slug", "categoryId", "tagIds", "pinned", "publishedAt"] as const) {
    const b = JSON.stringify(base[key]), l = JSON.stringify(local[key]), s = JSON.stringify(server[key]);
    if (l === s || s === b) Object.assign(draft, { [key]: local[key] });
    else if (l !== b) fields.push({ key, base: base[key], local: local[key], server: server[key] });
  }
  draft.markdown = parts.flatMap(part => part.kind === "text" ? part.lines : part.localLines).join("\n");
  return { parts, draft, fields, conflicts: parts.filter(part => part.kind === "conflict").length + fields.length };
}
