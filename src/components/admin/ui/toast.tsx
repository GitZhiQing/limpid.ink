"use client";

import { createContext, useContext, useRef, useState, useSyncExternalStore } from "react";
import { apiRequest } from "@/lib/api-client";
import { createToastStore, type ToastInput, type ToastStore } from "@/lib/toast";
import type { UndoToken } from "@/lib/undo";
import { Icon } from "../../icon";

const ToastContext = createContext<ToastStore | null>(null);

/** Shows `message`; with `undo`, the toast offers "撤销" that calls POST /api/admin/undo/:id and then
 *  `after` (refresh whatever shows the result). */
export type UndoableToast = Omit<ToastInput, "undo"> & { undo?: UndoToken; after?: () => void | Promise<void> };
export function useToast() {
  const store = useContext(ToastContext);
  if (!store) throw new Error("useToast must be used inside ToastProvider");
  return {
    show: (input: UndoableToast) => {
      const { undo, after, ...rest } = input;
      return store.show({
        ...rest,
        undo: undo ? async () => {
          await apiRequest(`/api/admin/undo/${undo.id}`, { method: "POST", body: "{}" });
          await after?.();
        } : undefined
      });
    },
    dismiss: store.dismiss
  };
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [store] = useState(createToastStore);
  return <ToastContext.Provider value={store}>{children}<ToastRegion store={store} /></ToastContext.Provider>;
}

function ToastRegion({ store }: { store: ToastStore }) {
  const state = useSyncExternalStore(store.subscribe, store.getState, store.getState);
  const region = useRef<HTMLDivElement>(null);
  const toast = state.toast;
  // The region is always in the page so screen readers announce each new message (role=status).
  return <div ref={region} className="lk-toast-region" role="status" aria-live="polite">
    {toast && <div key={toast.id} className="lk-toast" data-tone={toast.tone}
      onMouseEnter={store.pause} onMouseLeave={store.resume}
      onFocus={store.pause} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) store.resume(); }}
      onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); store.dismiss(toast.id); } }}>
      <span className="lk-toast-message">{toast.message}</span>
      <span className="lk-toast-actions">
        {toast.link && <a className="lk-toast-action subtle" href={toast.link.href} {...(toast.link.external && { target: "_blank", rel: "noopener" })}>{toast.link.label}{toast.link.external && <Icon name="external" className="external" />}</a>}
        {toast.action && <button type="button" className="lk-toast-action" onClick={() => { store.dismiss(toast.id); void toast.action?.run(); }}>{toast.action.label}</button>}
        {toast.undo && <button type="button" className="lk-toast-action" disabled={state.undoing} onClick={() => void store.undo()}>{state.undoing ? "正在撤销…" : "撤销"}</button>}
        <button type="button" className="lk-toast-action lk-toast-close" aria-label="关闭提示" onClick={() => store.dismiss(toast.id)}><Icon name="close" /></button>
      </span>
    </div>}
  </div>;
}
