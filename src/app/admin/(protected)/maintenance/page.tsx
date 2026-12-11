import { requireAdminPage } from "@/server/auth-page";
import { backupService } from "@/server/backups";
import { maintenanceService } from "@/server/maintenance";
import { MaintenanceWorkspace } from "@/components/admin/maintenance-workspace";

export const metadata = { title: "维护" };
export const runtime = "nodejs";
export default async function MaintenancePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const admin = await requireAdminPage();
  const backups = backupService();
  const [list, retention, { item }] = await Promise.all([backups.list(), backups.retention(), searchParams]);
  return <MaintenanceWorkspace initial={list} retention={retention} overview={maintenanceService().overview(admin.user.id, admin.session.id)} initialItem={typeof item === "string" && item.length <= 160 ? item : null} />;
}
