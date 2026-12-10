import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/admin/login-form";
import { getAuth } from "@/server/auth";
import { getDatabase } from "@/server/db";
import { adminOwner } from "@/server/db/schema";

export const metadata = { title: "管理员登录" };

export default async function LoginPage() {
  const current = await getAuth().api.getSession({ headers: new Headers(await headers()), query: { disableCookieCache: true } });
  if (current) redirect("/admin/posts");
  const initialized = !!getDatabase().db.select().from(adminOwner).get();
  return <main className="login-shell"><div className="login-frame">
    <section className="login-panel" aria-labelledby="login-title">
      <header className="login-header">
        <h1 id="login-title" className="login-title">Limpid.Ink</h1>
        <p className="login-subtitle">管理员登录</p>
      </header>
      <LoginForm initialized={initialized} />
    </section>
    <footer className="login-footer"><Link href="/">返回博客</Link></footer>
  </div></main>;
}
