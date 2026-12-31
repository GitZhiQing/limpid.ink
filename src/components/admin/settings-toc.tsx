"use client";

import { useEffect, useState } from "react";
import { settingsSections } from "./shell/navigation";

const ids = settingsSections.map(item => `settings-${item.key}`);

/** The settings directory is its own small client island, so following the scroll position only
 *  repaints these five links and never re-renders the settings forms. */
export function SettingsToc() {
  const [active, setActive] = useState(ids[0]);

  useEffect(() => {
    let frame = 0;
    const scroller = document.getElementById("admin-main");
    const update = () => {
      frame = 0;
      const stacked = window.matchMedia("(max-width: 1150px)").matches;
      const side = stacked ? document.querySelector(".lk-settings-side") : null;
      const line = stacked ? (side ? side.getBoundingClientRect().bottom : 0) + 24 : 100;
      let current = ids[0];
      for (const id of ids) {
        const element = document.getElementById(id);
        if (element && element.getBoundingClientRect().top <= line) current = id;
      }
      if (scroller) {
        if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4) current = ids[ids.length - 1];
      } else if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) current = ids[ids.length - 1];
      setActive(previous => previous === current ? previous : current);
    };
    const request = () => { if (!frame) frame = window.requestAnimationFrame(update); };
    update();
    scroller?.addEventListener("scroll", request, { passive: true });
    window.addEventListener("resize", request);
    window.addEventListener("hashchange", request);
    return () => {
      window.cancelAnimationFrame(frame);
      scroller?.removeEventListener("scroll", request);
      window.removeEventListener("resize", request);
      window.removeEventListener("hashchange", request);
    };
  }, []);

  return <nav className="lk-settings-toc" aria-label="设置目录">
    {settingsSections.map(item => {
      const id = `settings-${item.key}`;
      return <a key={item.key} href={`#${id}`} aria-current={active === id ? "location" : undefined}>{item.label}</a>;
    })}
  </nav>;
}
