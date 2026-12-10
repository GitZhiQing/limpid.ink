"use client";

import { useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import * as Dialog from "@radix-ui/react-dialog";
import { apiRequest } from "@/lib/api-client";
import type { AdminSession, AuditPage, SessionList, IntegrityRun, MaintenanceOverview } from "@/lib/maintenance";
import type { IntegrityReport } from "@/lib/backup";
import { Pager } from "./pager";
import { auditLabel } from "@/lib/audit-labels";

const date = (value: string) => new Date(value).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false });
const short = (value: string) => new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(value));
const shortId = (value: string) => value.length > 14 ? `${value.slice(0, 8)}…` : value;

/** "Edge · Windows" from a user-agent string; enough to recognise one's own devices. */
export function deviceName(agent: string | null) {
  if (!agent) return "未知设备";
  if (/^curl\//i.test(agent)) return "命令行（curl）";
  if (/^node\b/i.test(agent) || /undici/i.test(agent)) return "脚本（Node.js）";
  const browser = /Edg\//.test(agent) ? "Edge" : /OPR\//.test(agent) ? "Opera" : /Firefox\//.test(agent) ? "Firefox" : /Chrome\//.test(agent) ? "Chrome" : /Safari\//.test(agent) ? "Safari" : "浏览器";
  const system = /iPhone|iPad/.test(agent) ? "iOS" : /Android/.test(agent) ? "Android" : /Windows/.test(agent) ? "Windows" : /Mac OS X/.test(agent) ? "macOS" : /Linux/.test(agent) ? "Linux" : "";
  return system ? `${browser} · ${system}` : browser;
}

export function MaintenanceChecks({ lastCheck, onResult, onError }: { lastCheck: MaintenanceOverview["lastCheck"]; onResult: (value: { title: string; report: IntegrityReport }) => void; onError: (message: string) => void }) {
  const client = useQueryClient();
  const checks = useQuery({ queryKey: ["maintenance", "checks"], queryFn: () => apiRequest<{ items: IntegrityRun[] }>("/api/admin/maintenance?view=checks") });
  const check = useMutation({ mutationFn: () => apiRequest<IntegrityReport>("/api/admin/maintenance", { method: "POST", body: JSON.stringify({ action: "check" }) }) });
  return <div className="maintenance-split">
    <section className="admin-card maintenance-check-card" aria-labelledby="check-title">
      <h2 id="check-title">检查站点数据是否完好</h2>
      <p>逐一核对数据库和每一张图片文件：数据库有没有损坏、文章引用的图片是否都在、公开内容是否完整。发现问题会说明是哪一项。</p>
      <div className="maintenance-check-state">{lastCheck
        ? <><span className="status-badge" data-status={lastCheck.ok ? "published" : "failed"}>{lastCheck.ok ? "上次检查正常" : "上次检查发现问题"}</span><span className="muted">{date(lastCheck.at)}{!lastCheck.ok && lastCheck.code ? ` · ${lastCheck.code}` : ""}</span></>
        : <span className="status-badge" data-status="changed">还没检查过</span>}</div>
      <button className="btn btn-secondary" disabled={check.isPending} onClick={() => { onError(""); void check.mutateAsync().then(report => onResult({ title: "检查完成，数据完好", report })).catch(failure => onError(failure.message)).finally(() => void client.invalidateQueries({ queryKey: ["maintenance"] })); }}>{check.isPending ? "正在检查…" : "检查站点数据"}</button>
      <p className="muted">检查只读取，不修改任何内容。图片多时可能需要一会儿。</p>
    </section>
    <section className="admin-card" aria-labelledby="check-history-title">
      <h2 id="check-history-title">检查历史</h2>
      <ol className="maintenance-record-list">{checks.data?.items.map(item => <li key={item.id} className="check-row"><time className="mono">{date(item.checkedAt)}</time><span className="status-badge" data-status={item.ok ? "published" : "failed"}>{item.ok ? "正常" : "发现问题"}</span>{!item.ok && item.code && <span className="mono muted">{item.code}</span>}</li>)}</ol>
      {checks.data && !checks.data.items.length && <p className="empty-state">还没有检查记录。</p>}
      {checks.isPending && <p className="muted" role="status">正在读取…</p>}
    </section>
  </div>;
}

export function MaintenanceSessions() {
  const client = useQueryClient();
  const [pending, setPending] = useState<AdminSession | "others" | null>(null), [error, setError] = useState("");
  const [showExpired, setShowExpired] = useState(false), [showAll, setShowAll] = useState(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const sessions = useQuery({ queryKey: ["maintenance", "sessions"], queryFn: () => apiRequest<SessionList>("/api/admin/maintenance?view=sessions") });
  const revoke = useMutation({ mutationFn: (value: AdminSession | "others") => apiRequest("/api/admin/maintenance", { method: "POST", body: JSON.stringify(value === "others" ? { action: "revoke", scope: "others", confirm: true } : { action: "revoke", scope: "one", id: value.id, createdAt: value.createdAt, confirm: true }) }) });
  // The current device first, then the most recently used. Only the first ten show until asked.
  const items = [...(sessions.data?.items ?? [])].sort((a, b) => Number(b.current) - Number(a.current));
  const active = items.filter(item => !item.expired), expired = items.filter(item => item.expired);
  const others = active.filter(item => !item.current).length;
  const visible = showExpired ? items : active;
  const shown = showAll ? visible : visible.slice(0, 10);
  return <section className="admin-card maintenance-table-card" aria-labelledby="sessions-title">
    <div className="management-section-heading"><h2 id="sessions-title">登录设备</h2>
      <button className="btn btn-secondary btn-sm danger-outline" disabled={revoke.isPending || !items.some(item => !item.current)} onClick={event => { trigger.current = event.currentTarget; setPending("others"); }}>让其他设备全部退出</button></div>
    <p className="muted maintenance-intro">{others ? `除了你现在用的这个，还有 ${others} 个设备保持登录。不认识的设备请让它退出；退出后对方需要重新输入密码。` : "只有你现在用的这个设备在登录。"}</p>
    {error && <p className="error" role="alert">{error}</p>}
    <table className="maintenance-table session-table">
      <thead><tr><th scope="col">设备</th><th scope="col">最近使用</th><th scope="col">登录到期</th><th scope="col"><span className="sr-only">操作</span></th></tr></thead>
      <tbody>{shown.map(item => <tr key={item.id} data-current={item.current || undefined}>
        <td><strong>{deviceName(item.userAgent)}</strong>{item.current && <span className="status-badge" data-status="published">当前设备</span>}{item.expired && <span className="status-badge" data-status="withdrawn">已过期</span>}{item.ipAddress && <span className="muted mono">{item.ipAddress}</span>}</td>
        <td className="mono">{date(item.updatedAt)}</td>
        <td className="mono muted">{date(item.expiresAt)}</td>
        <td className="maintenance-row-actions">{!item.current && <button className="btn-row danger" disabled={revoke.isPending} onClick={event => { trigger.current = event.currentTarget; setPending(item); }} aria-label={`让设备退出 ${item.id}`}>退出</button>}</td>
      </tr>)}</tbody>
    </table>
    {sessions.isPending && <p className="muted" role="status">正在读取登录设备…</p>}
    <div className="maintenance-more">
      {visible.length > 10 && <button className="text-button" onClick={() => setShowAll(value => !value)}>{showAll ? "只显示最近 10 个" : `显示其余 ${visible.length - 10} 个`}</button>}
      {expired.length > 0 && <button className="text-button quiet" onClick={() => setShowExpired(value => !value)}>{showExpired ? "隐藏已过期的登录" : `包括 ${expired.length} 个已过期的登录`}</button>}
    </div>
    <Dialog.Root open={!!pending} onOpenChange={value => { if (!value && !revoke.isPending) setPending(null); }}><Dialog.Portal><Dialog.Overlay className="dialog-overlay" /><Dialog.Content className="confirm-dialog" onCloseAutoFocus={event => { event.preventDefault(); trigger.current?.focus(); }}>
      <Dialog.Title>{pending === "others" ? "让其他设备全部退出" : "让这个设备退出"}</Dialog.Title>
      <Dialog.Description>{pending === "others" ? `除你现在用的设备外，其余 ${items.filter(item => !item.current).length} 个登录会立即失效。` : `${pending ? deviceName(pending.userAgent) : ""} 的登录会立即失效。`}对方需要重新输入密码才能进入后台；密码和内容都不会改变。</Dialog.Description>
      <div className="dialog-actions"><Dialog.Close asChild><button className="btn btn-secondary" disabled={revoke.isPending}>取消</button></Dialog.Close><button className="btn btn-danger" disabled={revoke.isPending} onClick={() => { if (pending) void revoke.mutateAsync(pending).then(() => { setPending(null); setError(""); return client.invalidateQueries({ queryKey: ["maintenance"] }); }).catch(failure => { setError(failure.message); setPending(null); }); }}>{revoke.isPending ? "正在处理…" : "确认退出"}</button></div>
    </Dialog.Content></Dialog.Portal></Dialog.Root>
  </section>;
}

export function MaintenanceAudit() {
  const [page, setPage] = useState(1), [action, setAction] = useState(""), [resource, setResource] = useState("");
  const [from, setFrom] = useState(""), [to, setTo] = useState("");
  const [logins, setLogins] = useState(false), [more, setMore] = useState(false);
  const params = new URLSearchParams({ view: "audit", page: String(page), action, resource, kind: action ? "all" : logins ? "all" : "content" });
  if (from) params.set("from", from); if (to) params.set("to", to);
  const audit = useQuery({ queryKey: ["maintenance", "audit", page, action, resource, from, to, logins], queryFn: () => apiRequest<AuditPage>(`/api/admin/maintenance?${params}`) });
  const filtered = !!(action || resource || from || to);
  return <section className="admin-card maintenance-table-card" aria-labelledby="audit-title">
    <div className="management-section-heading"><h2 id="audit-title">操作记录</h2><span>{audit.data ? `${audit.data.total} 条${!logins && !action && audit.data.logins ? `，另有 ${audit.data.logins} 次登录未显示` : ""}` : ""}</span></div>
    <div className="maintenance-filter-bar">
      <label className="form-field">操作<select value={action} onChange={event => { setAction(event.target.value); setPage(1); }}><option value="">全部操作</option>{audit.data?.actions.map(value => <option key={value} value={value}>{auditLabel(value)}</option>)}</select></label>
      <label className="form-field">从<input type="date" value={from} onChange={event => { setFrom(event.target.value); setPage(1); }} /></label>
      <label className="form-field">到<input type="date" value={to} onChange={event => { setTo(event.target.value); setPage(1); }} /></label>
      <label className="pinned-control maintenance-toggle"><input type="checkbox" checked={logins} disabled={!!action} onChange={event => { setLogins(event.target.checked); setPage(1); }} />包括登录记录</label>
      <button className="text-button quiet" aria-expanded={more} onClick={() => setMore(value => !value)}>{more ? "收起" : "按编号查找"}</button>
      {filtered && <button className="text-button" onClick={() => { setAction(""); setResource(""); setFrom(""); setTo(""); setPage(1); }}>清除筛选</button>}
    </div>
    {more && <label className="form-field maintenance-id-filter">编号（文章、图片、备份等的 ID，可只填一部分）<input value={resource} onChange={event => { setResource(event.target.value); setPage(1); }} maxLength={100} spellCheck={false} /></label>}
    {audit.error && <p className="error" role="alert">{audit.error.message}</p>}
    <table className="maintenance-table audit-table">
      <thead><tr><th scope="col">时间</th><th scope="col">操作</th><th scope="col">对象</th><th scope="col"><span className="sr-only">详情</span></th></tr></thead>
      <tbody>{audit.data?.items.map(item => <tr key={item.id}>
        <td className="mono"><time dateTime={item.createdAt} title={date(item.createdAt)}>{short(item.createdAt)}</time></td>
        <td>{auditLabel(item.action)}</td>
        <td className="audit-subject">{item.subject ?? <span className="mono muted" title={item.resourceId}>{shortId(item.resourceId)}</span>}</td>
        <td className="maintenance-row-actions"><details className="disclosure audit-details"><summary>详情</summary><div className="audit-details-body"><p className="mono maintenance-path">{item.action}</p><p className="mono maintenance-path">{item.resourceId}</p>{Object.keys(item.details).length > 0 && <pre>{JSON.stringify(item.details, null, 2)}</pre>}</div></details></td>
      </tr>)}</tbody>
    </table>
    {audit.isPending && <p className="muted" role="status">正在读取操作记录…</p>}
    {audit.data && !audit.data.items.length && <p className="empty-state">{filtered ? "没有符合条件的记录。" : "还没有操作记录。"}</p>}
    {audit.data && audit.data.total > 0 && <Pager page={audit.data.page} pages={audit.data.pages} go={setPage} label="操作记录分页" />}
  </section>;
}
