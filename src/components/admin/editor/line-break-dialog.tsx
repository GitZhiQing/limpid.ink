"use client";

import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useMutation } from "@tanstack/react-query";
import type { LineBreaks, SettingsData } from "@/lib/management";
import { apiRequest } from "@/lib/api-client";
import { LineBreakOptions, lineBreakLabel } from "../line-break-options";

/** Take a snapshot on open: never submit changes against a version the author did not see. */
export function LineBreakDialog({ initial, close, saved }: {
  initial: SettingsData; close: () => void; saved: (data: SettingsData) => void;
}) {
  const [snapshot] = useState(initial);
  const [choice, setChoice] = useState<LineBreaks>(snapshot.values.lineBreaks);
  const { aboutMarkdown: _, ...preferences } = snapshot.values;
  const save = useMutation({
    mutationFn: () => apiRequest<SettingsData>("/api/admin/settings", {
      method: "PUT", body: JSON.stringify({ expectedVersion: snapshot.version, values: { ...preferences, lineBreaks: choice } })
    }),
    onSuccess: saved
  });
  return <Dialog.Root open onOpenChange={open => { if (!open && !save.isPending) close(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="dialog-overlay" />
      <Dialog.Content className="lk-dialog lk-break-dialog" aria-describedby={undefined}>
        <Dialog.Title className="sr-only">{lineBreakLabel}</Dialog.Title>
        <div className="lk-dialog-body">
          <LineBreakOptions value={choice} onChange={setChoice} disabled={save.isPending} />
          {save.error && <p className="error" role="alert">{save.error.message}</p>}
          <div className="lk-break-actions">
            <Dialog.Close asChild><button className="btn btn-secondary" disabled={save.isPending}>取消</button></Dialog.Close>
            <button type="button" className="btn btn-primary" disabled={save.isPending || choice === snapshot.values.lineBreaks} onClick={() => save.mutate()}>{save.isPending ? "保存中…" : "应用到全站"}</button>
          </div>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
