"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

function target(path: string) {
  if (path === "/") return { type: "home" };
  if (path === "/archive" || path === "/about" || path === "/moments") return { type: path.slice(1) };
  if (path.startsWith("/posts/")) return { type: "article", slug: path.slice(7) };
  if (path.startsWith("/moments/")) return { type: "moment", id: path.slice(9) };
}

// The shared layout survives client navigation. Ignore query changes, prefetched routes
// and tabs closed before display. Schedule once, even when effects replay in development.
export function PageViewTracker() {
  const pathname = usePathname();
  useEffect(() => {
    const page = target(pathname);
    if (!page) return;
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      if (document.visibilityState !== "visible") return;
      frame = requestAnimationFrame(() => {
        if (document.visibilityState !== "visible") return;
        document.removeEventListener("visibilitychange", schedule);
        void fetch("/api/views", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(page), keepalive: true, referrerPolicy: "origin"
        }).catch(() => { /* Reading never depends on analytics. */ });
      });
    };
    document.addEventListener("visibilitychange", schedule);
    schedule();
    return () => {
      document.removeEventListener("visibilitychange", schedule);
      cancelAnimationFrame(frame);
    };
  }, [pathname]);
  return null;
}
