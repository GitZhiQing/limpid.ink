"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { authClient } from "@/lib/auth-client";

const schema = z.object({ email: z.email("请输入有效的邮箱。"), password: z.string().min(1, "请输入密码。") });

export function LoginForm({ initialized }: { initialized: boolean }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), defaultValues: { email: "", password: "" } });
  const submit = handleSubmit(async values => {
    setError("");
    try {
      const result = await authClient.signIn.email({ email: values.email.trim().toLowerCase(), password: values.password });
      if (result.error) {
        setError(result.error.status === 429 ? "尝试过于频繁，请稍后再试。" : "邮箱或密码不正确。");
        return;
      }
      router.replace("/admin/posts");
      router.refresh();
    } catch {
      setError("暂时无法连接服务器，请重试。");
    }
  });
  return <>
    <form className="login-form" onSubmit={submit} noValidate aria-busy={isSubmitting}>
      <div className="login-field">
        <label className="login-label" htmlFor="login-email">邮箱</label>
        <input className="login-input" id="login-email" type="email" autoComplete="username" autoCapitalize="none" spellCheck={false} {...register("email")} disabled={isSubmitting} aria-invalid={!!errors.email} aria-describedby={errors.email ? "login-email-error" : undefined} />
        {errors.email && <span className="login-error" id="login-email-error" role="alert">{errors.email.message}</span>}
      </div>
      <div className="login-field">
        <label className="login-label" htmlFor="login-password">密码</label>
        <input className="login-input" id="login-password" type="password" autoComplete="current-password" {...register("password")} disabled={isSubmitting} aria-invalid={!!errors.password} aria-describedby={errors.password ? "login-password-error" : undefined} />
        {errors.password && <span className="login-error" id="login-password-error" role="alert">{errors.password.message}</span>}
      </div>
      {error && <p className="login-error" role="alert">{error}</p>}
      <button className="btn btn-primary login-submit" type="submit" disabled={isSubmitting || !initialized}>{isSubmitting ? "登录中…" : "登录"}</button>
    </form>
    <details className="login-help disclosure">
      <summary>{initialized ? "登录帮助" : "账号尚未初始化"}</summary>
      {initialized
        ? <p>在服务器终端运行 <code>npm run admin:reset</code> 重设密码，同时撤销旧会话。</p>
        : <p>在项目终端运行 <code>npm run admin:init</code>，完成后刷新此页。</p>}
    </details>
  </>;
}
