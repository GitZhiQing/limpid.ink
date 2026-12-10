"use client";

import { cloneElement, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { accountEmailSchema, accountPasswordSchema, type AccountData } from "@/lib/account";
import { apiRequest } from "@/lib/api-client";

const currentPassword = z.string().min(1, "请输入当前密码。");
const emailSchema = z.object({ email: accountEmailSchema, currentPassword });
const passwordSchema = z.object({ currentPassword, password: accountPasswordSchema, confirm: z.string() })
  .refine(values => values.password === values.confirm, { path: ["confirm"], message: "两次输入的新密码不一致。" });

// The error sits outside the <label> and is linked by aria-describedby, so a field keeps its
// accessible name while an error is shown.
function Field({ id, label, error, full, children }: { id: string; label: string; error?: string; full?: boolean; children: React.ReactElement<React.InputHTMLAttributes<HTMLInputElement>> }) {
  return <div className={full ? "form-field settings-full-field" : "form-field"}>
    <label htmlFor={id}>{label}</label>
    {cloneElement(children, { id, "aria-invalid": !!error, "aria-describedby": error ? `${id}-error` : undefined })}
    {error && <span className="form-error" id={`${id}-error`}>{error}</span>}
  </div>;
}

function signedOut(count = 0) { return count > 0 ? `其他 ${count} 个设备已退出登录。` : ""; }

export function AccountWorkspace({ initial }: { initial: AccountData }) {
  const [email, setEmail] = useState(initial.email);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const emailForm = useForm<z.infer<typeof emailSchema>>({ resolver: zodResolver(emailSchema), defaultValues: { email: "", currentPassword: "" } });
  const passwordForm = useForm<z.infer<typeof passwordSchema>>({ resolver: zodResolver(passwordSchema), defaultValues: { currentPassword: "", password: "", confirm: "" } });
  async function send(body: Record<string, string>) {
    setNotice(""); setError("");
    try { return await apiRequest<AccountData>("/api/admin/account", { method: "PUT", body: JSON.stringify(body) }); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "账号未修改，请重试。"); return null; }
  }
  const changeEmail = emailForm.handleSubmit(async values => {
    const result = await send({ action: "email", email: values.email.trim().toLowerCase(), currentPassword: values.currentPassword });
    if (!result) return;
    setEmail(result.email); emailForm.reset();
    setNotice(`登录邮箱已改为 ${result.email}。${signedOut(result.otherSessionsRevoked)}`);
  });
  const changePassword = passwordForm.handleSubmit(async values => {
    const result = await send({ action: "password", password: values.password, currentPassword: values.currentPassword });
    if (!result) return;
    passwordForm.reset();
    setNotice(`密码已修改。${signedOut(result.otherSessionsRevoked)}`);
  });
  const emailErrors = emailForm.formState.errors, passwordErrors = passwordForm.formState.errors;
  const emailBusy = emailForm.formState.isSubmitting, passwordBusy = passwordForm.formState.isSubmitting;
  return <section className="management-workspace settings-form"><div className="admin-page-heading"><div><h1>账号</h1><p className="admin-page-description">登录邮箱与密码</p></div></div>
    {notice && <p className="admin-notice" role="status">{notice}</p>}
    {error && <div className="management-error" role="alert"><p>{error}</p></div>}
    <form className="settings-section" onSubmit={changeEmail} noValidate aria-labelledby="account-email-title">
      <h2 id="account-email-title">登录邮箱</h2>
      <p className="account-current">当前：<span className="mono">{email}</span></p>
      <div className="settings-fields">
        <Field id="account-email" label="新邮箱" error={emailErrors.email?.message}><input type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} {...emailForm.register("email", { setValueAs: (value: string) => value.trim() })} disabled={emailBusy} /></Field>
        <Field id="account-email-password" label="当前密码" error={emailErrors.currentPassword?.message}><input type="password" autoComplete="current-password" {...emailForm.register("currentPassword")} disabled={emailBusy} /></Field>
      </div>
      <div className="settings-actions"><button className="btn btn-secondary" type="submit" disabled={emailBusy}>{emailBusy ? "修改中…" : "修改邮箱"}</button><span>修改后其他设备会退出登录</span></div>
    </form>
    <form className="settings-section" onSubmit={changePassword} noValidate aria-labelledby="account-password-title">
      <h2 id="account-password-title">密码</h2>
      <p className="account-hint">新密码 12–128 个字符。</p>
      <input type="email" autoComplete="username" value={email} readOnly hidden />
      <div className="settings-fields">
        <Field id="account-current-password" label="当前密码" error={passwordErrors.currentPassword?.message} full><input type="password" autoComplete="current-password" {...passwordForm.register("currentPassword")} disabled={passwordBusy} /></Field>
        <Field id="account-new-password" label="新密码" error={passwordErrors.password?.message}><input type="password" autoComplete="new-password" {...passwordForm.register("password")} disabled={passwordBusy} /></Field>
        <Field id="account-confirm-password" label="再次输入新密码" error={passwordErrors.confirm?.message}><input type="password" autoComplete="new-password" {...passwordForm.register("confirm")} disabled={passwordBusy} /></Field>
      </div>
      <div className="settings-actions"><button className="btn btn-secondary" type="submit" disabled={passwordBusy}>{passwordBusy ? "修改中…" : "修改密码"}</button><span>修改后其他设备会退出登录；忘记密码时只能在服务器上用 <code>npm run admin:reset</code> 重设</span></div>
    </form>
  </section>;
}
