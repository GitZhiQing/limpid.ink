"use client";

import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api-client";
import type { MediaInfo } from "@/lib/media";

type Health = { ok: boolean; issues: string[]; originalHash: string; repairs: { id: string; state: string; errorCode: string | null; reservedBytes: number; createdAt: string }[] };
export function MediaRepairTools({ item, updated }: { item: MediaInfo; updated: () => void }) {
  const [open, setOpen] = useState(false), [error, setError] = useState(""), [success, setSuccess] = useState("");
  const [version, setVersion] = useState(item.version), [original, setOriginal] = useState<File | null>(null);
  const query = useQuery({ queryKey: ["media", "health", item.id], queryFn: () => apiRequest<Health>(`/api/admin/media/${item.id}/repair`), enabled: open });
  const repair = useMutation({ mutationFn: (action: "repair" | "quarantine") => apiRequest<MediaInfo>(`/api/admin/media/${item.id}/repair`, { method: "POST", body: JSON.stringify({ action, expectedVersion: Math.max(version, item.version), confirm: true }) }) });
  const recover = useMutation({ mutationFn: async () => {
    if (!original) throw new Error("请选择原图的完整备份文件。");
    if (original.size > 10 * 1024 ** 2) throw new Error("单张原图最多10MiB。");
    const response = await fetch(`/api/admin/media/${item.id}/repair`, { method: "POST", headers: { "Content-Type": original.type || "application/octet-stream", "X-Expected-Version": String(Math.max(version, item.version)), "X-Confirm-Original-Recovery": "true" }, body: original });
    const data = await response.json(); if (!response.ok) throw new Error(data.error?.message ?? "恢复原图失败。"); return data as MediaInfo;
  } });
  async function run(action: "repair" | "quarantine" | "recover") {
    const message = action === "quarantine" ? "隔离会立即停止此媒体访问（包括公开引用），但保留文件和内容引用。继续？" : "修复会新增派生文件并保留原图、旧派生及部分失败文件，仍计入额度；不会改写历史图注。继续？";
    if (!window.confirm(message)) return; setError(""); setSuccess("");
    try { const result = action === "recover" ? await recover.mutateAsync() : await repair.mutateAsync(action); setVersion(result.version); setSuccess(action === "quarantine" ? "已隔离，文件未删除。" : "已修复并写入数据库；原图与旧文件保留。请刷新阅读页面。"); updated(); await query.refetch(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "修复未确认成功。"); updated(); }
  }
  return <details className="media-repair-tools disclosure-section" open={open} onToggle={event => setOpen(event.currentTarget.open)}><summary>文件检查与修复</summary>
    <p className="muted">图片显示不出来、缩略图缺失时再用：先检查原图和各个尺寸是否完好，再决定重建还是隔离。</p>
    {query.data && <><p>{query.data.ok ? "当前原图与派生图完整。" : query.data.issues.join("；") || "图片未就绪。"}</p><p className="mono maintenance-path">原图 SHA-256：{query.data.originalHash}</p></>}
    <div className="management-form-actions"><button className="btn btn-secondary btn-sm" disabled={repair.isPending || recover.isPending} onClick={() => void run("repair")}>{item.state === "failed" || item.state === "processing" ? "恢复中断上传" : "重建派生图"}</button><button className="text-button danger" disabled={repair.isPending || recover.isPending || item.state === "failed"} onClick={() => void run("quarantine")}>隔离损坏媒体</button></div>
    <p className="muted">修复只更换派生图指针，旧文件保留。原图缺失或损坏时，只接受哈希完全相同的备份字节；另一张图片请新增上传。</p>
    <div className="file-field"><label className="btn btn-secondary btn-sm file-button">选择原图备份<input type="file" accept="image/jpeg,image/png,image/webp" aria-label="原图备份文件" onChange={event => setOriginal(event.target.files?.[0] ?? null)} /></label><span>{original?.name ?? "未选择文件"}</span>{original && <button className="btn btn-secondary btn-sm" disabled={repair.isPending || recover.isPending} onClick={() => void run("recover")}>从备份字节恢复原图</button>}</div>
    {(error || query.error) && <p className="error" role="alert">{error || query.error?.message}</p>}{success && <p role="status">{success}</p>}
    {query.data?.repairs.length ? <p className="muted">已有 {query.data.repairs.length} 次修复记录，失败或中断的新文件仍计入额度。</p> : null}
  </details>;
}
