"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";
import { canLeaveEditor } from "@/lib/editor-navigation";

export function LogoutButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function logout() {
    setBusy(true); setError("");
    try {
      if (!await canLeaveEditor()) { setError("还有未保存内容，请先保存或导出。"); return; }
      const result = await authClient.signOut();
      if (result.error) throw new Error("logout");
      router.replace("/admin/login"); router.refresh();
    } catch { setError("退出失败，请重试。"); } finally { setBusy(false); }
  }
  return <div className="lk-logout"><button type="button" className="btn btn-secondary lk-danger" onClick={logout} disabled={busy}>{busy ? "正在退出…" : "退出登录"}</button>{error && <p className="error" role="alert">{error}</p>}</div>;
}
