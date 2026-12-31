"use client";

import type { ReactNode } from "react";
import { PageHeading } from "../admin-page";
import { PageTabs } from "../shell/page-tabs";

/** Categories and tags share one destination and one list-detail page frame. */
export function TaxonomyLayout({ tab, action, children }: { tab: "categories" | "tags"; action?: ReactNode; children: ReactNode }) {
  return <section className={`lk-page lk-taxonomy${tab === "categories" ? " lk-directory" : ""}`} aria-label={tab === "categories" ? "分类" : "标签"}>
    <PageHeading title="分类与标签">
      <PageTabs label="分类与标签视图" variant="segmented" tabs={[
        { href: "/admin/categories", label: "分类", current: tab === "categories" },
        { href: "/admin/tags", label: "标签", current: tab === "tags" }
      ]} />
      {action}
    </PageHeading>
    {children}
  </section>;
}
