"use client";

import * as React from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./dialog";

type ConfirmDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: React.ReactNode;
  children?: React.ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: "primary" | "danger";
  busy?: boolean;
  onConfirm: () => void;
  returnFocusTo?: React.RefObject<HTMLElement | null>;
};

// One confirmation pattern for the admin: the safe action comes first in the DOM (so it receives focus),
// the committed action is a single solid button, and a busy request cannot be dismissed accidentally.
export function ConfirmDialog({ open, onOpenChange, title, description, children, confirmLabel, cancelLabel = "取消", tone = "danger", busy = false, onConfirm, returnFocusTo }: ConfirmDialogProps) {
  return <Dialog open={open} onOpenChange={next => { if (!next && !busy) onOpenChange(false); }}>
    <DialogContent variant="confirm" aria-describedby={description ? undefined : undefined} onCloseAutoFocus={event => {
      if (!returnFocusTo?.current) return;
      event.preventDefault();
      returnFocusTo.current.focus();
    }}>
      <DialogTitle>{title}</DialogTitle>
      {description && <DialogDescription asChild><div>{description}</div></DialogDescription>}
      {children}
      <div className="dialog-actions">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => onOpenChange(false)}>{cancelLabel}</button>
        <button type="button" className={tone === "danger" ? "btn btn-danger" : "btn btn-primary"} disabled={busy} onClick={onConfirm}>{confirmLabel}</button>
      </div>
    </DialogContent>
  </Dialog>;
}
