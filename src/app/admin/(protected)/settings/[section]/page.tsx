import { notFound } from "next/navigation";
import { requireAdminPage } from "@/server/auth-page";
import { readSettings } from "@/server/settings";
import { articleService } from "@/server/articles";
import { accountService } from "@/server/account";
import { backupService } from "@/server/backups";
import { maintenanceService } from "@/server/maintenance";
import { isSettingsSection, sectionLabel } from "@/lib/settings-sections";
import { SettingsWorkspace } from "@/components/admin/settings-workspace";
import { AccountWorkspace } from "@/components/admin/account-workspace";
import { MaintenanceWorkspace } from "@/components/admin/maintenance-workspace";
import { SettingsRecords } from "@/components/admin/maintenance-records";

export const runtime = "nodejs";
type Props = { params: Promise<{ section: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: Props) {
  const { section } = await params;
  return { title: isSettingsSection(section) ? `${sectionLabel(section)} · 设置` : "设置" };
}

export default async function SettingsSectionPage({ params, searchParams }: Props) {
  const admin = await requireAdminPage();
  const { section } = await params;
  if (!isSettingsSection(section)) notFound();
  if (section === "site" || section === "home" || section === "about") {
    // The public articles let the home section show what the home page becomes for any pair of counts.
    return <SettingsWorkspace key={section} section={section} initial={readSettings()} candidates={articleService().homeCandidates()} />;
  }
  if (section === "account") return <AccountWorkspace initial={accountService().read(admin.user.id)} />;
  const overview = maintenanceService().overview(admin.user.id, admin.session.id);
  if (section === "backups") {
    const backups = backupService();
    const [list, retention, { item }] = await Promise.all([backups.list(), backups.retention(), searchParams]);
    return <MaintenanceWorkspace initial={list} retention={retention} overview={overview} initialItem={typeof item === "string" && item.length <= 160 ? item : null} />;
  }
  return <SettingsRecords section={section} overview={overview} />;
}
