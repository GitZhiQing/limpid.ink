import { requireAdminPage } from "@/server/auth-page";
import { readSettings } from "@/server/settings";
import { articleService } from "@/server/articles";
import { SettingsWorkspace } from "@/components/admin/settings-workspace";

export const metadata = { title: "站点设置" };
export default async function SettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminPage();
  const { item } = await searchParams;
  // The public articles let the page show what the home page becomes for any pair of counts.
  return <SettingsWorkspace initial={readSettings()} candidates={articleService().homeCandidates()} initialItem={typeof item === "string" ? item : null} />;
}
