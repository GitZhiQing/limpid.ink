"use client";

import { cloneElement, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { accountEmailSchema, accountPasswordSchema, type AccountData } from "@/lib/account";
import { apiRequest } from "@/lib/api-client";
import { Card, Checklist, FormField, PageHeading } from "./admin-page";
import { SettingsSessions } from "./account-sessions";
import { LogoutButton } from "./logout-button";
import { PageTabs } from "./shell/page-tabs";
import { settingsSections } from "./shell/navigation";

type Change = "email" | "password";
type Feedback = { form: Change; error?: boolean; message: string };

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
  const client = useQueryClient();
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  function message(form: Change) {
    if (feedback?.form !== form) return null;
    return feedback.error ? <p className="management-error" role="alert">{feedback.message}</p>
      : <p className="admin-notice" role="status">{feedback.message}</p>;
  }
  const emailForm = useForm<z.infer<typeof emailSchema>>({ resolver: zodResolver(emailSchema), defaultValues: { email: "", currentPassword: "" } });
  const passwordForm = useForm<z.infer<typeof passwordSchema>>({ resolver: zodResolver(passwordSchema), defaultValues: { currentPassword: "", password: "", confirm: "" } });
  const [password, confirm] = useWatch({ control: passwordForm.control, name: ["password", "confirm"] });
  async function send(body: { action: Change; currentPassword: string; email?: string; password?: string }) {
    setFeedback(null);
    try {
      const result = await apiRequest<AccountData>("/api/admin/account", { method: "PUT", body: JSON.stringify(body) });
      // Both changes sign out other devices. Keep the list on this page in sync.
      void client.invalidateQueries({ queryKey: ["maintenance", "sessions"] });
      return result;
    } catch (failure) {
      setFeedback({ form: body.action, error: true, message: failure instanceof Error ? failure.message : "账号未修改，请重试。" });
      return null;
    }
  }
  const changeEmail = emailForm.handleSubmit(async values => {
    const result = await send({ action: "email", email: values.email.trim().toLowerCase(), currentPassword: values.currentPassword });
    if (!result) return;
    setEmail(result.email); emailForm.reset();
    setFeedback({ form: "email", message: `登录邮箱已改为 ${result.email}。${signedOut(result.otherSessionsRevoked)}` });
  });
  const changePassword = passwordForm.handleSubmit(async values => {
    const result = await send({ action: "password", password: values.password, currentPassword: values.currentPassword });
    if (!result) return;
    passwordForm.reset();
    setFeedback({ form: "password", message: `密码已修改。${signedOut(result.otherSessionsRevoked)}` });
  });
  const emailErrors = emailForm.formState.errors, passwordErrors = passwordForm.formState.errors;
  const emailBusy = emailForm.formState.isSubmitting, passwordBusy = passwordForm.formState.isSubmitting;
  const characters = [...(password ?? "")].length;
  const tabs = settingsSections.map(item => ({ href: item.href, label: item.label, current: item.key === "account" }));
  return <section className="lk-page lk-settings">
    <PageHeading title="设置" />
    <PageTabs label="设置分段" tabs={tabs} />
    <div className="lk-settings-body">
      <section className="account-workspace">
        <div className="account-forms">
      <form onSubmit={changeEmail} noValidate aria-labelledby="account-email-title" onChange={() => { if (feedback?.form === "email") setFeedback(null); }}>
        <Card title={<span id="account-email-title">登录邮箱</span>}>
          <div className="settings-fields">
            <div className="settings-field">
              <span className="settings-label">当前邮箱</span>
              <span className="mono account-current">{email}</span>
            </div>
            <Field id="account-email" label="新邮箱" error={emailErrors.email?.message}>
              <input type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} {...emailForm.register("email", { setValueAs: (value: string) => value.trim() })} disabled={emailBusy} />
            </Field>
            <Field id="account-email-password" label="当前密码" error={emailErrors.currentPassword?.message}>
              <input type="password" autoComplete="current-password" {...emailForm.register("currentPassword")} disabled={emailBusy} />
            </Field>
            <div className="account-actions"><button className="btn btn-secondary" type="submit" disabled={emailBusy}>{emailBusy ? "修改中…" : "修改邮箱"}</button></div>
            {message("email")}
          </div>
        </Card>
      </form>
      <form onSubmit={changePassword} noValidate aria-labelledby="account-password-title" onChange={() => { if (feedback?.form === "password") setFeedback(null); }}>
        <Card title={<span id="account-password-title">密码</span>}>
          <input type="email" autoComplete="username" value={email} readOnly hidden />
          <div className="settings-fields">
            <Field id="account-current-password" label="当前密码" error={passwordErrors.currentPassword?.message}>
              <input type="password" autoComplete="current-password" {...passwordForm.register("currentPassword")} disabled={passwordBusy} />
            </Field>
            <Field id="account-new-password" label="新密码" error={passwordErrors.password?.message}>
              <input type="password" autoComplete="new-password" {...passwordForm.register("password")} disabled={passwordBusy} />
            </Field>
            <Field id="account-confirm-password" label="再次输入新密码" error={passwordErrors.confirm?.message}>
              <input type="password" autoComplete="new-password" {...passwordForm.register("confirm")} disabled={passwordBusy} />
            </Field>
            <Checklist items={[{ ok: characters >= 12 && characters <= 128, text: `12–128 个字符（已输 ${characters} 个）` }, { ok: !!password && password === confirm, text: "两次输入一致" }]} />
            <div className="account-actions">
              <button className="btn btn-secondary" type="submit" disabled={passwordBusy}>{passwordBusy ? "修改中…" : "修改密码"}</button>
              <details className="disclosure"><summary>忘记密码？</summary><p>请在服务器上运行 <code>npm run admin:reset</code> 重设密码。</p></details>
            </div>
            {message("password")}
          </div>
        </Card>
      </form>
    </div>
        <SettingsSessions />
        <section className="account-signout">
          <h2>当前设备</h2>
          <LogoutButton />
        </section>
      </section>
    </div>
  </section>;
}
