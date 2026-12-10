import { requireAdminPage } from "@/server/auth-page";
import { accountService } from "@/server/account";
import { AccountWorkspace } from "@/components/admin/account-workspace";

export const metadata = { title: "账号" };
export const runtime = "nodejs";
export default async function AccountPage() {
  const admin = await requireAdminPage();
  return <AccountWorkspace initial={accountService().read(admin.user.id)} />;
}
