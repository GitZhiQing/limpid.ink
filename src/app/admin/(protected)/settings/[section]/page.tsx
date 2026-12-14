import { notFound, permanentRedirect } from "next/navigation";
import { requireAdminPage } from "@/server/auth-page";
import { readSettings } from "@/server/settings";
import { articleService } from "@/server/articles";
import { accountService } from "@/server/account";
import { backupService } from "@/server/backups";
import { maintenanceService } from "@/server/maintenance";
import { isSettingsSection, movedSection, sectionLabel, settingsHref } from "@/lib/settings-sections";
import { SettingsWorkspace } from "@/components/admin/settings-workspace";
import { AccountWorkspace } from "@/components/admin/account-workspace";
import { MaintenanceWorkspace } from "@/components/admin/maintenance-workspace";

export const runtime = "nodejs";
type Props = { params: Promise<{ section: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: Props) {
  const { section } = await params;
  return { title: isSettingsSection(section) ? `${sectionLabel(section)} · 设置` : "设置" };
}

export default async function SettingsSectionPage({ params, searchParams }: Props) {
  const admin = await requireAdminPage();
  const { section } = await params;
  const { item } = await searchParams;
  const opened = typeof item === "string" && item.length <= 160 ? item : null;
  if (!isSettingsSection(section)) {
    // A section that used to be a page of its own: its part of the page that holds it now.
    const place = movedSection(section);
    if (!place) notFound();
    permanentRedirect(settingsHref(place, opened && place.section === "maintenance" ? `item=${encodeURIComponent(opened)}` : ""));
  }
  // The pinned public articles, so the home section can list them and put them in order.
  if (section === "site") return <SettingsWorkspace initial={readSettings()} pinned={articleService().homePinned()} />;
  if (section === "account") return <AccountWorkspace initial={accountService().read(admin.user.id)} />;
  const backups = backupService();
  const [list, retention] = await Promise.all([backups.list(), backups.retention()]);
  return <MaintenanceWorkspace initial={list} retention={retention} overview={maintenanceService().overview(admin.user.id, admin.session.id)} initialItem={opened} />;
}
