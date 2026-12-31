import { Suspense } from "react";
import { Sidebar } from "@/components/admin/shell/sidebar";
import { AdminScrollReset } from "@/components/admin/shell/scroll-reset";

// Every page under this layout must call requireAdminPage() itself, and every API validates the
// session server-side. The layout stays synchronous so the admin tree is not split into a
// streaming Suspense fallback (which caused a hydration mismatch on full page loads); only the
// sidebar, which reads the address's query, sits in its own boundary.
export default function ProtectedLayout({ children }: { children: React.ReactNode }) {
  return <div className="lk-app">
    <AdminScrollReset />
    <a className="lk-skip-link" href="#admin-main">跳到主要内容</a>
    <Suspense fallback={<aside className="lk-rail" aria-label="侧栏" />}><Sidebar /></Suspense>
    <main id="admin-main" className="lk-main" tabIndex={-1}>{children}</main>
  </div>;
}
