"use client";

import { LogoutButton } from "./logout-button";

import { cloneElement, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { accountEmailSchema, accountPasswordSchema, type AccountData } from "@/lib/account";
import { apiRequest } from "@/lib/api-client";
import { Card, Checklist, FormField, PageHeading } from "./admin-page";
import { SettingsSessions } from "./maintenance-records";

/* The 账号 page of /admin/settings: the sign-in email, the password, and the devices signed in (#sessions).
   Each form is one column, like the 站点 page: a field per row, the button under them. */

const currentPassword = z.string().min(1, "请输入当前密码。");
const emailSchema = z.object({ email: accountEmailSchema, currentPassword });
const passwordSchema = z.object({ currentPassword, password: accountPasswordSchema, confirm: z.string() })
  .refine(values => values.password === values.confirm, { path: ["confirm"], message: "两次输入的新密码不一致。" });

// The error sits outside the <label> and is linked by aria-describedby, so a field keeps its
// accessible name while an error is shown.
function Field({ id, label, help, error, children }: { id: string; label: string; help?: React.ReactNode; error?: string; children: React.ReactElement<React.InputHTMLAttributes<HTMLInputElement>> }) {
  const described = [help && `${id}-help`, error && `${id}-error`].filter(Boolean).join(" ");
  return <FormField label={label} htmlFor={id} help={help} error={error}>
    {cloneElement(children, { id, "aria-invalid": !!error || undefined, "aria-describedby": described || undefined })}
  </FormField>;
}

function signedOut(count = 0) { return count > 0 ? `其他 ${count} 个设备已退出登录。` : ""; }

export function AccountWorkspace({ initial }: { initial: AccountData }) {
  const [email, setEmail] = useState(initial.email);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const emailForm = useForm<z.infer<typeof emailSchema>>({ resolver: zodResolver(emailSchema), defaultValues: { email: "", currentPassword: "" } });
  const passwordForm = useForm<z.infer<typeof passwordSchema>>({ resolver: zodResolver(passwordSchema), defaultValues: { currentPassword: "", password: "", confirm: "" } });
  const [password, confirm] = useWatch({ control: passwordForm.control, name: ["password", "confirm"] });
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
  const characters = [...(password ?? "")].length;
  return <section className="management-workspace account-workspace">
    <PageHeading title="账号" summary="登录后台用的邮箱、密码和登录中的设备" />
    {notice && <p className="admin-notice" role="status">{notice}</p>}
    {error && <div className="management-error" role="alert"><p>{error}</p></div>}
    <form onSubmit={changeEmail} noValidate aria-labelledby="account-email-title">
      <Card title={<span id="account-email-title">登录邮箱</span>}>
        <div className="settings-fields">
          <p className="settings-lead">现在是 <span className="mono account-current">{email}</span>。登录后台用，不会公开。修改后，除了现在这台，其他设备都要重新登录。</p>
          <Field id="account-email" label="新邮箱" error={emailErrors.email?.message}><input type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} {...emailForm.register("email", { setValueAs: (value: string) => value.trim() })} disabled={emailBusy} /></Field>
          <Field id="account-email-password" label="当前密码" error={emailErrors.currentPassword?.message}><input type="password" autoComplete="current-password" {...emailForm.register("currentPassword")} disabled={emailBusy} /></Field>
          <div><button className="btn btn-secondary" type="submit" disabled={emailBusy}>{emailBusy ? "修改中…" : "修改邮箱"}</button></div>
        </div>
      </Card>
    </form>
    <form onSubmit={changePassword} noValidate aria-labelledby="account-password-title" className="account-password-form">
      <Card title={<span id="account-password-title">密码</span>}>
        <input type="email" autoComplete="username" value={email} readOnly hidden />
        <div className="settings-fields">
          <p className="settings-lead">修改后，其他设备都要重新登录。忘记密码时，后台没有找回入口，只能在服务器上运行 <code>npm run admin:reset</code> 重设。</p>
          <Field id="account-current-password" label="当前密码" error={passwordErrors.currentPassword?.message}><input type="password" autoComplete="current-password" {...passwordForm.register("currentPassword")} disabled={passwordBusy} /></Field>
          <Field id="account-new-password" label="新密码" error={passwordErrors.password?.message}><input type="password" autoComplete="new-password" {...passwordForm.register("password")} disabled={passwordBusy} /></Field>
          <div>
            <Field id="account-confirm-password" label="再次输入新密码" error={passwordErrors.confirm?.message}><input type="password" autoComplete="new-password" {...passwordForm.register("confirm")} disabled={passwordBusy} /></Field>
            <Checklist items={[{ ok: characters >= 12 && characters <= 128, text: `12–128 个字符（现在 ${characters} 个）` }, { ok: !!password && password === confirm, text: "两次输入一致" }]} />
          </div>
          <div><button className="btn btn-secondary" type="submit" disabled={passwordBusy}>{passwordBusy ? "修改中…" : "修改密码"}</button></div>
        </div>
      </Card>
    </form>
    <SettingsSessions />
    <Card title="当前设备">
      <div className="settings-fields"><p className="settings-lead">只退出这台设备，其他设备保持登录。</p><LogoutButton /></div>
    </Card>
  </section>;
}
