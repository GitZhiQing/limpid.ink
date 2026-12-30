"use client";

import { useEffect, useState } from "react";
import { useNewArticle } from "../shell/new-article";

/** What the editor area shows before an article is chosen. */
export function EmptyPane() {
  const newArticle = useNewArticle();
  const [key, setKey] = useState("Ctrl N");
  useEffect(() => { if (/Mac|iPhone|iPad/.test(navigator.platform)) setKey("⌘N"); }, []);
  return <section className="lk-empty-pane" aria-label="未选择文章">
    <div className="lk-writing-welcome">
      <h2>从这里开始写</h2>
      <p>选一篇，或 <button type="button" className="lk-link-button" onClick={() => void newArticle.run()} disabled={newArticle.pending}>新建文章</button><kbd>{key}</kbd></p>
      <p>输入 <kbd>/</kbd> 插入内容，选中文字设置格式。</p>
    </div>
  </section>;
}
