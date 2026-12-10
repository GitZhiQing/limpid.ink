"use client";

export type EditorLeaveDetail = { waitUntil: (result: Promise<boolean>) => void };
export async function canLeaveEditor() {
  const checks: Promise<boolean>[] = [];
  window.dispatchEvent(new CustomEvent<EditorLeaveDetail>("limpid:leave-editor", { detail: { waitUntil: result => checks.push(result) } }));
  return (await Promise.all(checks)).every(Boolean);
}
