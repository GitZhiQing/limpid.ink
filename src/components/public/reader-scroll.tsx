"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";

/** The reading surface scrolls inside this container, below the fixed owner bar and page header.
 *  A new page starts at its top; hash links and the archive's saved reading position scroll here. */
export function ReaderScroll({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const hash = decodeURIComponent(location.hash.slice(1));
    const target = hash ? document.getElementById(hash) : null;
    if (target && target !== element && element.contains(target)) {
      requestAnimationFrame(() => target.scrollIntoView({ block: "start" }));
      return;
    }
    element.scrollTop = 0;
  }, [pathname]);
  return <div className="reader-scroll" ref={ref}><span id="top" className="reader-top" aria-hidden="true" />{children}</div>;
}
