import type { Metadata } from "next";
import { AdminProviders } from "@/components/admin/providers";
import "./admin.css";
import "./workspace.css";
import "./editor.css";
import "./library.css";

export const metadata: Metadata = { robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return <AdminProviders>{children}</AdminProviders>;
}
