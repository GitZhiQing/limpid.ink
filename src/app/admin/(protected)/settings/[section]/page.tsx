import { notFound, permanentRedirect } from "next/navigation";
import { requireAdminPage } from "@/server/auth-page";
import { readSettings } from "@/server/settings";
import { readConfig } from "@/server/config";
import { articleService } from "@/server/articles";
import { agentKeyService } from "@/server/agent-keys";
import { accountService } from "@/server/account";
import { movedSection } from "@/lib/settings-sections";
import { SettingsWorkspace, type SettingsWorkspaceSection } from "@/components/admin/settings-workspace";
import { AccountWorkspace } from "@/components/admin/account-workspace";
import { settingsSections } from "@/components/admin/shell/navigation";

export const runtime = "nodejs";
type Props = { params: Promise<{ section: string }> };

const workspaceSections: SettingsWorkspaceSection[] = ["site", "writing", "agent", "backup"];

export async function generateMetadata({ params }: Props) {
  const { section } = await params;
  return { title: settingsSections.find(item => item.key === section)?.title ?? "设置" };
}

export default async function SettingsSectionPage({ params }: Props) {
  const admin = await requireAdminPage();
  const { section } = await params;
  if (section === "account") return <AccountWorkspace initial={accountService().read(admin.user.id)} />;
  if (workspaceSections.includes(section as SettingsWorkspaceSection)) {
    return <SettingsWorkspace section={section as SettingsWorkspaceSection} initial={readSettings()} pinned={articleService().homePinned()}
      origin={readConfig().origin} agentKeys={agentKeyService().list().items} />;
  }
  const destination = movedSection(section);
  if (!destination) notFound();
  permanentRedirect(destination);
}
