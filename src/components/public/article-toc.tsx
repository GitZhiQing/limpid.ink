"use client";

import { useEffect, useRef, useState } from "react";
import type { TocEntry } from "@/lib/toc";
import { Icon } from "../icon";

/** Long articles list their h2 sections twice: a rail fixed beside the paper on wide screens and a
 *  collapsed block above the title on narrow ones. One scroll spy drives both. */
export function ArticleToc({ items }: { items: TocEntry[] }) {
  const [active, setActive] = useState(0);
  const side = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const inline = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    let frame = 0;
    const scroller = document.querySelector<HTMLElement>(".reader-scroll");
    const update = () => {
      frame = 0;
      const header = document.querySelector(".site-header");
      const line = (header ? header.getBoundingClientRect().bottom : 100) + 40;
      let index = 0;
      items.forEach((item, position) => {
        const heading = document.getElementById(item.id);
        if (heading && heading.getBoundingClientRect().top <= line) index = position;
      });
      if (scroller) {
        if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4) index = items.length - 1;
      } else if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) index = items.length - 1;
      setActive(previous => previous === index ? previous : index);
    };
    const request = () => { if (!frame) frame = window.requestAnimationFrame(update); };
    update();
    scroller?.addEventListener("scroll", request, { passive: true });
    window.addEventListener("resize", request);
    return () => {
      window.cancelAnimationFrame(frame);
      scroller?.removeEventListener("scroll", request);
      window.removeEventListener("resize", request);
    };
  }, [items]);

  useEffect(() => {
    const box = list.current, nav = side.current;
    if (!box || !nav) return;
    let alive = true;
    const measure = () => {
      if (!alive || getComputedStyle(nav).display === "none") return;
      const rows = [...box.querySelectorAll("li")];
      if (rows.length < 2) return;
      const centers = rows.map(row => row.offsetTop + row.offsetHeight / 2);
      box.style.setProperty("--rail-top", `${centers[0]}px`);
      box.style.setProperty("--rail-bottom", `${box.offsetHeight - centers[centers.length - 1]}px`);
      box.style.setProperty("--toc-progress", `${Math.max(0, centers[Math.min(active, centers.length - 1)] - centers[0])}px`);
    };
    measure();
    window.addEventListener("resize", measure);
    document.fonts?.ready.then(measure).catch(() => undefined);
    return () => { alive = false; window.removeEventListener("resize", measure); };
  }, [active, items]);

  return <>
    <details className="toc-inline" ref={inline}>
      <summary><Icon name="chevronDown" className="disclosure-chevron" />目录</summary>
      <ol>
        {items.map((item, index) => <li key={item.id}>
          <a href={`#${item.id}`} aria-current={index === active ? "location" : undefined} onClick={() => { if (inline.current) inline.current.open = false; }}>{item.text}</a>
        </li>)}
      </ol>
    </details>
    <nav className="toc-side" aria-label="文章目录" ref={side}>
      <p className="toc-title">目录</p>
      <div className="toc-list" ref={list}>
        <span className="toc-rail" aria-hidden="true"><span className="toc-progress" /></span>
        <ol>
          {items.map((item, index) => <li key={item.id} data-state={index < active ? "passed" : index === active ? "current" : "future"}>
            <span className="toc-dot" aria-hidden="true" />
            <a href={`#${item.id}`} aria-current={index === active ? "location" : undefined}>{item.text}</a>
          </li>)}
        </ol>
      </div>
    </nav>
  </>;
}
