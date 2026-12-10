"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { setupSchema } from "@/lib/account";
import { apiRequest, ApiError } from "@/lib/api-client";
import { authClient } from "@/lib/auth-client";

const schema = setupSchema.extend({ confirm: z.string() }).refine(values => values.password === values.confirm, { path: ["confirm"], message: "两次输入的密码不一致。" });

export function SetupForm() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [taken, setTaken] = useState(false);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), defaultValues: { email: "", password: "", confirm: "" } });
  const submit = handleSubmit(async values => {
    setError("");
    const email = values.email.trim().toLowerCase();
    try {
      await apiRequest("/api/admin/setup", { method: "POST", body: JSON.stringify({ email, password: values.password }) });
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 409) { setTaken(true); return; }
      setError(failure instanceof ApiError && failure.status === 429 ? "尝试过于频繁，请稍后再试。" : failure instanceof Error ? failure.message : "账号未创建，请重试。");
      return;
    }
    // The account exists now; signing in is the ordinary login, so a failure here only means "log in by hand".
    try {
      const result = await authClient.signIn.email({ email, password: values.password });
      if (result.error) throw new Error("sign-in");
      router.replace("/admin/posts");
    } catch { router.replace("/admin/login"); }
    router.refresh();
  });
  if (taken) return <div className="login-form" role="alert">
    <p className="login-note">博主账号已经创建，此页面已关闭。</p>
    <Link className="btn btn-primary login-submit" href="/admin/login">去登录</Link>
  </div>;
  return <>
    <form className="login-form" onSubmit={submit} noValidate aria-busy={isSubmitting}>
      <div className="login-field">
        <label className="login-label" htmlFor="setup-email">邮箱</label>
        <input className="login-input" id="setup-email" type="email" autoComplete="username" autoCapitalize="none" spellCheck={false} {...register("email", { setValueAs: (value: string) => value.trim() })} disabled={isSubmitting} aria-invalid={!!errors.email} aria-describedby={errors.email ? "setup-email-error" : undefined} />
        {errors.email && <span className="login-error" id="setup-email-error" role="alert">{errors.email.message}</span>}
      </div>
      <div className="login-field">
        <label className="login-label" htmlFor="setup-password">密码</label>
        <input className="login-input" id="setup-password" type="password" autoComplete="new-password" {...register("password")} disabled={isSubmitting} aria-invalid={!!errors.password} aria-describedby={errors.password ? "setup-password-error" : "setup-password-hint"} />
        {errors.password ? <span className="login-error" id="setup-password-error" role="alert">{errors.password.message}</span> : <span className="login-hint" id="setup-password-hint">12–128 个字符</span>}
      </div>
      <div className="login-field">
        <label className="login-label" htmlFor="setup-confirm">再次输入密码</label>
        <input className="login-input" id="setup-confirm" type="password" autoComplete="new-password" {...register("confirm")} disabled={isSubmitting} aria-invalid={!!errors.confirm} aria-describedby={errors.confirm ? "setup-confirm-error" : undefined} />
        {errors.confirm && <span className="login-error" id="setup-confirm-error" role="alert">{errors.confirm.message}</span>}
      </div>
      {error && <p className="login-error" role="alert">{error}</p>}
      <button className="btn btn-primary login-submit" type="submit" disabled={isSubmitting}>{isSubmitting ? "创建中…" : "创建并登录"}</button>
    </form>
    <p className="login-note">这是站点唯一的博主账号。创建后此页面关闭，以后从登录页进入后台；邮箱和密码可在后台「账号」里修改。</p>
  </>;
}
