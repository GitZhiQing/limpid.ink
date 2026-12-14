import { notFound, permanentRedirect } from "next/navigation";
import { requireAdminPage } from "@/server/auth-page";
import { readSettings } from "@/server/settings";
import { articleService } from "@/server/articles";
import { accountService } from "@/server/account";
import { movedSection } from "@/lib/settings-sections";
import { SettingsWorkspace } from "@/components/admin/settings-workspace";
import { AccountWorkspace } from "@/components/admin/account-workspace";

export const runtime = "nodejs";
type Props = { params: Promise<{ section: string }> };

export async function generateMetadata({ params }: Props) {
  return { title: (await params).section === "account" ? "账号" : "设置" };
}

export default async function SettingsSectionPage({ params }: Props) {
  const admin = await requireAdminPage();
  const { section } = await params;
  if (section === "site") return <SettingsWorkspace initial={readSettings()} pinned={articleService().homePinned()} />;
  if (section === "account") return <AccountWorkspace initial={accountService().read(admin.user.id)} />;
  const destination = movedSection(section);
  if (!destination) notFound();
  permanentRedirect(destination);
}
