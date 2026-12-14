"use client";

import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api-client";
import { fullDateTime } from "@/lib/admin-format";
import { Card } from "./admin-page";
import { downloadMarkdown } from "./posts/content-transfer";
import { useToast } from "./ui/toast";

const latestKey = ["backups", "latest"] as const;
type Created = { item: { createdAt: string }; verified: true; auditRecorded: boolean };

export function DataManagement({ unsaved }: { unsaved: boolean }) {
  const client = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const latest = useQuery({
    queryKey: latestKey,
    queryFn: ({ signal }) => apiRequest<{ latestAt: string | null }>("/api/admin/backups", { signal })
  });
  const download = useMutation({ mutationFn: () => downloadMarkdown("all") });
  const backup = useMutation({
    mutationFn: () => apiRequest<Created>("/api/admin/backups", { method: "POST", body: JSON.stringify({ action: "create" }) }),
    onSuccess: async result => {
      await client.cancelQueries({ queryKey: latestKey });
      client.setQueryData(latestKey, { latestAt: result.item.createdAt });
      setOpen(false);
      toast.show({ message: result.auditRecorded ? "备份已保存到服务器，校验通过" : "备份已完成，但未能写入操作记录" });
    }
  });
  const busy = backup.isPending || download.isPending;
  return <Card title="数据管理" id="data" className="lk-data-management">
    <div className="lk-data-action">
      <div>
        <h3>导出内容</h3>
        <p className="settings-help">下载文章草稿、公开版及配图，含回收站文章，不含小记。</p>
        {download.error && <p className="error" role="alert">{download.error.message}</p>}
      </div>
      <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => download.mutate()}>{download.isPending ? "正在打包…" : "导出 Markdown"}</button>
    </div>
    <div className="lk-data-action">
      <div>
        <h3>完整备份</h3>
        <p className="settings-help" role="status">{unsaved ? "请先保存或撤销设置修改。" : latest.isPending ? "正在读取备份时间…" : latest.error ? "无法读取最近备份时间。" : latest.data.latestAt ? `最近备份：${fullDateTime(latest.data.latestAt)}` : "暂无完整备份"}</p>
      </div>
      <Dialog.Root open={open} onOpenChange={next => { if (!backup.isPending) { backup.reset(); setOpen(next); } }}>
        <Dialog.Trigger asChild><button type="button" className="btn btn-secondary" disabled={busy || unsaved}>立即备份</button></Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="dialog-overlay" />
          <Dialog.Content className="confirm-dialog">
            <Dialog.Title>立即备份</Dialog.Title>
            <Dialog.Description>将数据库、图片和配置保存到服务器，完成后自动校验。不会覆盖已有备份。</Dialog.Description>
            {backup.error && <p className="error" role="alert">{backup.error.message}</p>}
            <div className="dialog-actions">
              <Dialog.Close asChild><button type="button" className="btn btn-secondary" disabled={backup.isPending}>取消</button></Dialog.Close>
              <button type="button" className="btn btn-primary" disabled={busy || unsaved} onClick={() => backup.mutate()}>{backup.isPending ? "备份并校验中…" : "开始备份"}</button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  </Card>;
}
