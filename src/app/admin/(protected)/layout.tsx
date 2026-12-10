import { AdminNavigation } from "@/components/admin/navigation";

// Every page under this layout must call requireAdminPage() itself, and every API validates the
// session server-side. The layout stays synchronous so the admin tree is not split into a
// streaming Suspense fallback (which caused a hydration mismatch on full page loads).
export default function ProtectedLayout({ children }: { children: React.ReactNode }) {
  return <div className="admin-shell"><AdminNavigation /><main className="admin-content">{children}</main></div>;
}
