import Link from "next/link";
import { redirect } from "next/navigation";
import { SetupForm } from "@/components/admin/setup-form";
import { hasAdministrator } from "@/server/admin-account";
import { getDatabase } from "@/server/db";
import { ThemeToggle } from "@/components/ui/theme-toggle";

export const metadata = { title: "创建作者账号" };

// Shown only on first start. Once the owner exists this page is closed and sends visitors to login.
export default function SetupPage() {
  if (hasAdministrator(getDatabase())) redirect("/admin/login");
  return <main className="login-shell"><ThemeToggle className="login-theme" /><div className="login-frame">
    <section className="login-panel" aria-labelledby="setup-title">
      <header className="login-header">
        <h1 id="setup-title" className="login-title">Limpid.Ink</h1>
        <p className="login-subtitle">首次启动，创建作者账号</p>
      </header>
      <SetupForm />
    </section>
    <footer className="login-footer"><Link href="/">返回博客</Link></footer>
  </div></main>;
}
