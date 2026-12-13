"use client";

import { useEffect, useState } from "react";
import { useNewArticle } from "../shell/sidebar";

/** What the editor area shows before an article is chosen. */
export function EmptyPane() {
  const newArticle = useNewArticle();
  const [key, setKey] = useState("Ctrl N");
  useEffect(() => { if (/Mac|iPhone|iPad/.test(navigator.platform)) setKey("⌘N"); }, []);
  return <section className="lk-empty-pane" aria-label="未选择文章">
    <p>选一篇，或 <button type="button" className="lk-link-button" onClick={() => void newArticle.run()} disabled={newArticle.pending}>新建</button><kbd>{key}</kbd></p>
  </section>;
}
