"use client";

import { useEffect } from "react";
import type { EditorLeaveDetail } from "./editor-navigation";

export function useUnsaved(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const message = "有未保存的内容。确定放弃这些修改并离开？";
    const unload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    const click = (event: MouseEvent) => {
      const link = (event.target as Element)?.closest<HTMLAnchorElement>("a[href]");
      if (!link || link.target === "_blank" || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      if (!window.confirm(message)) { event.preventDefault(); event.stopPropagation(); }
    };
    const leave = (event: Event) => { (event as CustomEvent<EditorLeaveDetail>).detail.waitUntil(Promise.resolve(window.confirm(message))); };
    window.addEventListener("beforeunload", unload); window.addEventListener("limpid:leave-editor", leave); document.addEventListener("click", click, true);
    return () => { window.removeEventListener("beforeunload", unload); window.removeEventListener("limpid:leave-editor", leave); document.removeEventListener("click", click, true); };
  }, [dirty]);
}
