"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

/** The admin's main column keeps its own scroll position, so each page starts at the top (or at
 *  the hash target it was opened for) instead of inheriting the previous page's offset. */
export function AdminScrollReset() {
  const pathname = usePathname();
  useEffect(() => {
    const main = document.getElementById("admin-main");
    if (!main) return;
    const hash = decodeURIComponent(location.hash.slice(1));
    const target = hash ? document.getElementById(hash) : null;
    if (target && target !== main && main.contains(target)) {
      requestAnimationFrame(() => target.scrollIntoView({ block: "start" }));
      return;
    }
    main.scrollTop = 0;
  }, [pathname]);
  return null;
}
