import { requireAdminPage } from "@/server/auth-page";
import { readSettings } from "@/server/settings";
import { readConfig } from "@/server/config";
import { articleService } from "@/server/articles";
import { agentKeyService } from "@/server/agent-keys";
import { accountService } from "@/server/account";
import { SettingsWorkspace } from "@/components/admin/settings-workspace";

export const runtime = "nodejs";
export const metadata = { title: "设置" };

export default async function SettingsPage() {
  const admin = await requireAdminPage();
  return <SettingsWorkspace initial={readSettings()} pinned={articleService().homePinned()}
    origin={readConfig().origin} agentKeys={agentKeyService().list().items} account={accountService().read(admin.user.id)} />;
}
