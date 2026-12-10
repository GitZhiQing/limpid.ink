import { requireAdminPage } from "@/server/auth-page";
import { backupService } from "@/server/backups";
import { maintenanceService } from "@/server/maintenance";
import { MaintenanceWorkspace } from "@/components/admin/maintenance-workspace";

export const metadata = { title: "维护" };
export const runtime = "nodejs";
export default async function MaintenancePage() {
  const admin = await requireAdminPage();
  const backups = backupService();
  const [list, retention] = await Promise.all([backups.list(), backups.retention()]);
  return <MaintenanceWorkspace initial={list} retention={retention} overview={maintenanceService().overview(admin.user.id, admin.session.id)} />;
}
