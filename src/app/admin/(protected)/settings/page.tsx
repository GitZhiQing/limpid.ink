import { requireAdminPage } from "@/server/auth-page";
import { readSettings } from "@/server/settings";
import { SettingsWorkspace } from "@/components/admin/settings-workspace";

export const metadata = { title: "站点设置" };
export default async function SettingsPage() {
  await requireAdminPage();
  return <SettingsWorkspace initial={readSettings()} />;
}
